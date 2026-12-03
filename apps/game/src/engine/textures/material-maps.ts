// Generated material maps (normal, roughness, height) beside the world's base colour textures
// (`work/texture-pbr-contract.md`; owner rules: `work/texture-pbr-owner.md`). The bake publishes one index at
// `gameFileUrl('material-maps.json')`: per original source image, each channel's KTX2 file per texture quality, plus the
// runtime routes that sample each source (`loose` textures, and glTF images by name inside `models`). The renderer binds
// a source's maps to every lit world material that samples it.
//
// Rules this module keeps:
// - Each channel is an independent internal toggle, all off by default. With every channel off nothing is fetched,
//   not even the index, and no material changes (the authored look).
// - Only enabled channels are requested, and never a channel the material already has (an authored normal, bump,
//   displacement or roughness input wins).
// - Loaded maps are shared: one texture per file, counted per binding, freed when the last binding lets go (a channel
//   switched off, a scene torn down, a material disposed).
// - A newer quality or toggle state supersedes a load in flight: its result is dropped, never applied.
import type { Texture } from 'three/webgpu';

import { createLogger } from '@botzin/log/logger';
import {
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping
} from 'three/webgpu';

import type { TextureQuality } from './world-textures.ts';

import { GAME_FILES_ROOT, gameFileUrl } from '../assets/game-files.ts';
import {
  readMaterialMapSettings,
  subscribeMaterialMapSettings
} from './material-map-settings.ts';

const log = createLogger().scope('material-maps');

/** The texture qualities, lowest first (`TEXTURE_QUALITIES` of `world-textures.ts`, which imports this module). */
const TEXTURE_QUALITIES: readonly TextureQuality[] = [
  'classic',
  'low',
  'medium',
  'high',
  'ultra'
];

/** The generated channels a player-invisible toggle enables, each on its own. */
export const MATERIAL_MAP_CHANNELS = ['normal', 'roughness', 'height'] as const;

/** One generated channel. */
export type MaterialMapChannel = (typeof MATERIAL_MAP_CHANNELS)[number];

/** The toggles' state: each channel on or off, and the normal method (`learned` when absent). */
export type MaterialMapToggles = Readonly<
  Record<MaterialMapChannel, boolean> & { normalMethod?: NormalMethod }
>;

/** Which generated normal the `normal` channel loads: the learned (PBRify NormalV3) map or the Sobel one. */
export type NormalMethod = 'learned' | 'sobel';

/** Every channel off: the default, and the authored look. */
export const MATERIAL_MAPS_OFF: MaterialMapToggles = {
  height: false,
  normal: false,
  roughness: false
};

/** Reads the toggles and reports their changes (`material-map-settings.ts`). */
export type MaterialMapSettingsSource = {
  readonly read: () => MaterialMapToggles;
  /** Calls `listener` with each new state, synchronously; returns the unsubscribe. */
  readonly subscribe: (
    listener: (toggles: MaterialMapToggles) => void
  ) => () => void;
};

/** Settings that never turn anything on (tests, pages without the toggles). */
export const NO_MATERIAL_MAP_SETTINGS: MaterialMapSettingsSource = {
  /** Every channel off. */
  read: () => MATERIAL_MAPS_OFF,
  /** Never changes. */
  subscribe: () => () => undefined
};

/** The renderer's toggles: the internal settings module (debug levers and the console write it). */
export const MATERIAL_MAP_SETTINGS: MaterialMapSettingsSource = {
  read: readMaterialMapSettings,
  subscribe: subscribeMaterialMapSettings
};

/** Binds targets to the maps of a scene's quality; `bind` returns the unbind, which frees what the target held. */
export type MaterialMapBinder = {
  readonly bind: (target: MaterialMapTarget) => () => void;
};

/** The maps bound to one base colour layer; a channel that is off, authored or missing is absent. */
export type MaterialMapLayer = Readonly<{
  height?: Texture;
  normal?: Texture;
  roughness?: Texture;
}>;

/**
 * A lit world material (or a material group: the terrain's blended layers) that can sample generated maps beside its
 * base colour textures. Unlit HUD, particle and effect materials are never targets.
 */
export type MaterialMapTarget = {
  /**
   * Installs the layers, one per base (undefined: that layer has none), or no maps at all (`undefined`, the authored
   * shader). Rebuilds the shader; called at a binding change only, never per frame.
   */
  readonly applyMaterialMaps: (
    layers: readonly (MaterialMapLayer | undefined)[] | undefined
  ) => void;
  /** The channels the source material already has (an authored map or node input): never requested or replaced. */
  readonly authoredMapChannels: () => ReadonlySet<MaterialMapChannel>;
  /** The base colour textures it samples, one per layer (the tagged textures the world loader returned). */
  readonly materialMapBases: () => readonly (Texture | undefined)[];
};

/** Where a base colour texture came from: its normalized route, and its glTF image name inside a model. */
export type MaterialSourceTag = Readonly<{ image?: string; route: string }>;

const tags = new WeakMap<Texture, MaterialSourceTag>();

/**
 * Records where a loaded base texture came from (the world loader does, for every texture it returns).
 * @param texture the texture the materials sample
 * @param tag its route, and its glTF image name for a model's texture
 */
export const tagMaterialSource = (texture: Texture, tag: MaterialSourceTag) => {
  tags.set(texture, tag);
};

/** The tag of a base texture, if the world loader loaded it. */
export const materialSourceTag = (texture: Texture) => tags.get(texture);

/** A quality's entries of one channel, by texture quality. */
type ChannelFiles = ReadonlyMap<TextureQuality, string>;

/** The index's file keys: the learned normal is `normal`, its Sobel alternate `sobel`. */
type FileChannel = 'height' | 'normal' | 'roughness' | 'sobel';

const FILE_CHANNELS: readonly FileChannel[] = [
  'normal',
  'sobel',
  'roughness',
  'height'
];

/** The parsed `material-maps.json`. */
export type MaterialMapIndex = Readonly<{
  /** Runtime route (normalized) to source ID. */
  loose: ReadonlyMap<string, string>;
  /** Runtime model route (normalized) to its glTF image names (lower case) and their source IDs. */
  models: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /** Source ID to its channels' files. */
  sources: ReadonlyMap<
    string,
    Readonly<Partial<Record<FileChannel, ChannelFiles>>>
  >;
}>;

/** The empty index: nothing binds. */
export const NO_MATERIAL_MAP_INDEX: MaterialMapIndex = {
  loose: new Map(),
  models: new Map(),
  sources: new Map()
};

/** The tier and Classic suffixes the pack puts before an extension, and the extensions of a route. */
const ROUTE_SUFFIX =
  /(?:\.(?:classic|low|medium|high|ultra))?\.(?:ktx2\.glb|ktx2|glb|webp|png|jpe?g)$/u;

/** The transport prefixes before a route: the dev root, a release's `game/files` bundle, the legacy lobby world bundle. */
const TRANSPORT_PREFIX = /^.*?\/(?:__dev|game\/files|lobby\/world)\//u;

/**
 * A runtime URL or route as the index keys it: lower case, no query, no transport prefix (this build's game files
 * root, `/__dev/`, a `game/files/` bundle, the legacy `/lobby/world/` bundle), no leading slash, and no file suffix (a tier or Classic marker with its
 * `.ktx2`/`.ktx2.glb`, else one extension). `/__dev/textures/detail1.png.high.ktx2` -> `textures/detail1.png`.
 * @param url the URL a consumer asked the world loader for
 * @param root this build's game files root
 * @returns the route key
 */
export const materialRouteKey = (url: string, root = GAME_FILES_ROOT) => {
  const path = url.replace(/[?#].*$/u, '');
  const below = path.startsWith(root)
    ? path.slice(root.length)
    : path.replace(TRANSPORT_PREFIX, '');

  return below.replace(/^\/+/u, '').replace(ROUTE_SUFFIX, '').toLowerCase();
};

/**
 * An index key as stored: the bake writes routes already normalized (suffix removed), so only case and a leading slash
 * are folded; normalizing again would strip a kept source extension (`textures/detail1.png`).
 */
const indexRouteKey = (route: string) =>
  route.replace(/^\/+/u, '').toLowerCase();

/** Whether a map path is a relative KTX2 game-file path (never absolute, never escaping the root). */
const isMapPath = (path: unknown): path is string =>
  typeof path === 'string' &&
  path.endsWith('.ktx2') &&
  !/^(?:\/|[a-z][\d+.a-z-]*:)/iu.test(path) &&
  !path.split('/').includes('..');

/** A plain object's entries, or an error naming `what`. */
const entriesOf = (value: unknown, what: string) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`invalid material map index: ${what}`);
  return Object.entries(value as Record<string, unknown>);
};

/**
 * Parses `material-maps.json` (version 1). A malformed entry is an error, never skipped.
 * @param json the parsed document
 * @returns the index
 */
export const parseMaterialMapIndex = (json: unknown): MaterialMapIndex => {
  if (
    typeof json !== 'object' ||
    json === null ||
    (json as { version?: unknown }).version !== 1
  )
    throw new Error('invalid material map index: version');
  const document = json as Record<string, unknown>;
  const sources = new Map<string, Partial<Record<FileChannel, ChannelFiles>>>();
  for (const [id, value] of entriesOf(document.sources ?? {}, 'sources')) {
    const channels: Partial<Record<FileChannel, ChannelFiles>> = {};
    const fields = new Map(entriesOf(value, `source ${id}`));
    for (const channel of FILE_CHANNELS) {
      const files = fields.get(channel);
      if (files === undefined) continue;
      const byQuality = new Map<TextureQuality, string>();
      for (const [quality, path] of entriesOf(files, `${id} ${channel}`)) {
        if (
          !(TEXTURE_QUALITIES as readonly string[]).includes(quality) ||
          !isMapPath(path)
        )
          throw new Error(
            `invalid material map index: ${id} ${channel} ${quality}`
          );
        byQuality.set(quality as TextureQuality, path);
      }
      channels[channel] = byQuality;
    }
    sources.set(id.toLowerCase(), channels);
  }
  const loose = new Map<string, string>();
  for (const [route, id] of entriesOf(document.loose ?? {}, 'loose')) {
    if (typeof id !== 'string')
      throw new Error(`invalid material map index: loose ${route}`);
    loose.set(indexRouteKey(route), id.toLowerCase());
  }
  const models = new Map<string, Map<string, string>>();
  for (const [route, images] of entriesOf(document.models ?? {}, 'models')) {
    const byImage = new Map<string, string>();
    for (const [image, id] of entriesOf(images, `model ${route}`)) {
      if (typeof id !== 'string')
        throw new Error(`invalid material map index: ${route} ${image}`);
      byImage.set(image.toLowerCase(), id.toLowerCase());
    }
    models.set(indexRouteKey(route), byImage);
  }
  return { loose, models, sources };
};

/** Fetches this build's material map index; a pack without one (404) binds nothing. */
export const fetchMaterialMapIndex = async (): Promise<MaterialMapIndex> => {
  const response = await fetch(gameFileUrl('material-maps.json'));
  if (response.status === 404) return NO_MATERIAL_MAP_INDEX;
  if (!response.ok)
    throw new Error(`material map index: ${String(response.status)}`);
  return parseMaterialMapIndex(await response.json());
};

/**
 * The file a quality loads from a channel's entries: the quality's own, else the nearest lower one; a channel listing
 * only higher qualities gives its lowest (the contract always lists `classic` and `low`).
 * @param files the channel's entries
 * @param quality the scene's texture quality
 * @returns the relative path, if any
 */
export const pickMapFile = (files: ChannelFiles, quality: TextureQuality) => {
  for (let at = TEXTURE_QUALITIES.indexOf(quality); at >= 0; at -= 1) {
    const level = TEXTURE_QUALITIES[at];
    const path = level === undefined ? undefined : files.get(level);
    if (path !== undefined) return path;
  }
  for (const level of TEXTURE_QUALITIES) {
    const path = files.get(level);
    if (path !== undefined) return path;
  }
  return undefined;
};

/** The source ID a tagged base texture samples, if the index lists one. */
export const sourceOfTag = (index: MaterialMapIndex, tag: MaterialSourceTag) =>
  tag.image === undefined
    ? index.loose.get(tag.route)
    : index.models.get(tag.route)?.get(tag.image);

/** The channels to load for a target: the enabled ones it has not authored. */
const wantedChannels = (
  toggles: MaterialMapToggles,
  authored: ReadonlySet<MaterialMapChannel>
) => MATERIAL_MAP_CHANNELS.filter((c) => toggles[c] && !authored.has(c));

/** The relative paths one layer loads, by channel (none for an untagged or unlisted base). */
export const layerMapFiles = (
  index: MaterialMapIndex,
  base: Texture | undefined,
  channels: readonly MaterialMapChannel[],
  quality: TextureQuality,
  normalMethod: NormalMethod
): Partial<Record<MaterialMapChannel, string>> => {
  const tag = base === undefined ? undefined : materialSourceTag(base);
  const id = tag === undefined ? undefined : sourceOfTag(index, tag);
  const source = id === undefined ? undefined : index.sources.get(id);
  const files: Partial<Record<MaterialMapChannel, string>> = {};
  if (source === undefined) return files;
  for (const channel of channels) {
    const key: FileChannel =
      channel === 'normal' && normalMethod === 'sobel' ? 'sobel' : channel;
    const entries = source[key];
    const path =
      entries === undefined ? undefined : pickMapFile(entries, quality);
    if (path !== undefined) files[channel] = path;
  }
  return files;
};

/** Prepares a decoded map as linear data sampled like the base: repeat, trilinear, top row first. */
const asMapData = (texture: Texture) => {
  texture.colorSpace = NoColorSpace;
  texture.flipY = false;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  if (
    (texture as { isCompressedTexture?: boolean }).isCompressedTexture !==
      true &&
    texture.mipmaps.length <= 1
  ) {
    texture.mipmaps = [];
    texture.generateMipmaps = true;
  }
  texture.needsUpdate = true;
  return texture;
};

/** The renderer's generated-map loader: one index, one shared texture per file, one binder per scene. */
export type MaterialMaps = {
  /** Stops following the settings and frees every map. */
  readonly dispose: () => void;
  /** The number of map textures held now (tests and the leak check). */
  readonly held: () => number;
  /** Whether the index was requested (it never is while every channel is off). */
  readonly indexRequested: () => boolean;
  /** How many map files were requested so far (a queued request dropped before it started is not one). */
  readonly requests: () => number;
  /** A binder for one scene at its quality reader. */
  readonly scene: (quality: () => TextureQuality) => MaterialMapScene;
};

/** A scene's binder: `refresh` re-reads its quality; `dispose` unbinds every target and frees their maps. */
export type MaterialMapScene = MaterialMapBinder & {
  readonly dispose: () => void;
  /** Settles once no binding is loading (tests, the debug seam). */
  readonly idle: () => Promise<void>;
  readonly refresh: () => void;
};

/** What `createMaterialMaps` needs; everything but the loader is injectable for tests. */
export type MaterialMapsOptions = {
  readonly fetchIndex?: () => Promise<MaterialMapIndex>;
  /** Loads one KTX2 file (the renderer's loader). */
  readonly loadKtx2: (url: string) => Promise<Texture>;
  readonly settings?: MaterialMapSettingsSource;
  /** A map file's URL; `gameFileUrl` (maps are never relative to a model or a lobby bundle). */
  readonly urlOf?: (path: string) => string;
};

/** Map files decoding at once, across every scene: as many as the texture quality swaps (`SWAP_CONCURRENCY`). */
export const MAP_CONCURRENCY = 2;

/** The cause a map request that nobody wants any more ends with before it started. */
const abandoned = (url: string) => {
  const error = new Error(`${url}: no longer wanted`);
  error.name = 'AbortError';
  return error;
};

/** One bound target: what it shows, what it holds, and the refresh in flight. */
type Binding = {
  applied: string;
  generation: number;
  held: readonly string[];
  request: MapRequest | undefined;
  readonly target: MaterialMapTarget;
};

/** One shared map file: its decode, its users, and the texture once decoded. */
type MapEntry = {
  readonly load: Promise<Texture>;
  refs: number;
  /** Ends a queued entry before its request starts. */
  readonly reject: (error: Error) => void;
  /** Starts the request (once a decode slot is free). */
  readonly start: () => void;
  started: boolean;
  texture: Texture | undefined;
  readonly url: string;
};

/** One refresh's maps: the references it took, until it applies them or a newer one supersedes it. */
type MapRequest = {
  readonly key: string;
  live: boolean;
  readonly urls: readonly string[];
};

/** Creates the renderer's generated-map loader over the toggles. */
export const createMaterialMaps = ({
  fetchIndex = fetchMaterialMapIndex,
  loadKtx2,
  settings = NO_MATERIAL_MAP_SETTINGS,
  urlOf = gameFileUrl
}: MaterialMapsOptions): MaterialMaps => {
  let toggles = settings.read();
  let index: MaterialMapIndex | undefined;
  let indexLoad: Promise<MaterialMapIndex> | undefined;
  const entries = new Map<string, MapEntry>();
  /** Entries waiting for a decode slot; the newest request starts first. */
  const queue: MapEntry[] = [];
  let active = 0;
  let requests = 0;
  const scenes = new Set<{ dispose: () => void; refreshAll: () => void }>();

  /** Fetches the index once, on first need; a failure binds nothing and is reported once. */
  const loadIndex = () => {
    indexLoad ??= fetchIndex().then(
      (loaded) => {
        index = loaded;
        return loaded;
      },
      (error: unknown) => {
        log.error('material map index not loaded; no maps bind', {
          message: error instanceof Error ? error.message : String(error)
        });
        index = NO_MATERIAL_MAP_INDEX;
        return NO_MATERIAL_MAP_INDEX;
      }
    );
    return indexLoad;
  };

  /** Starts queued requests while a slot is free; an entry nobody holds any more is skipped, never fetched. */
  const pump = () => {
    while (active < MAP_CONCURRENCY && queue.length > 0) {
      const entry = queue.pop();
      if (entry === undefined) break;
      if (entries.get(entry.url) !== entry) continue;
      active += 1;
      entry.start();
    }
  };

  /** Takes one reference on a map file, queueing its decode on the first. */
  const acquire = (url: string) => {
    let entry = entries.get(url);
    if (entry === undefined) {
      /** Settles the entry with its texture (set by the promise below). */
      let resolve: (texture: Texture) => void = () => undefined;
      /** Ends the entry with an error (set by the promise below). */
      let reject: (error: Error) => void = () => undefined;
      const load = new Promise<Texture>((done, fail) => {
        resolve = done;
        reject = fail;
      });
      const created: MapEntry = {
        load,
        refs: 0,
        reject,
        /** Requests and decodes the file in a free slot. */
        start: () => {
          created.started = true;
          requests += 1;
          void loadKtx2(url)
            .then(
              (texture) => {
                created.texture = asMapData(texture);
                // Every user let go while it decoded.
                if (entries.get(url) !== created) texture.dispose();
                resolve(texture);
              },
              (error: unknown) => {
                // The entry goes so a later bind retries; the binding waiting on it reports the failure.
                if (entries.get(url) === created) entries.delete(url);
                reject(
                  error instanceof Error ? error : new Error(String(error))
                );
              }
            )
            .finally(() => {
              active -= 1;
              pump();
            });
        },
        started: false,
        texture: undefined,
        url
      };
      // A binding always waits on it with `allSettled`; this keeps an unwaited rejection quiet.
      load.catch(() => undefined);
      entry = created;
      entries.set(url, entry);
      queue.push(entry);
    }
    entry.refs += 1;
    return entry;
  };

  /** Gives back one reference; the last frees the texture (or frees it on arrival, or drops the queued request). */
  const release = (url: string) => {
    const entry = entries.get(url);
    if (entry === undefined) return;
    entry.refs -= 1;
    if (entry.refs > 0) return;
    entries.delete(url);
    if (!entry.started) {
      const at = queue.indexOf(entry);
      if (at >= 0) queue.splice(at, 1);
      entry.reject(abandoned(url));
      return;
    }
    entry.texture?.dispose();
  };

  const unsubscribe = settings.subscribe((next) => {
    toggles = next;
    for (const scene of scenes) scene.refreshAll();
  });

  /** One scene's binder. */
  const scene = (quality: () => TextureQuality): MaterialMapScene => {
    const bindings = new Set<Binding>();
    let closed = false;
    let loading = 0;
    const waiting: (() => void)[] = [];

    /** Wakes `idle` waiters once nothing loads. */
    const settle = () => {
      if (loading === 0) for (const wake of waiting.splice(0)) wake();
    };

    /** Ends a binding's refresh in flight: its references go back now, so its queued requests never start. */
    const supersede = (binding: Binding) => {
      binding.generation += 1;
      const request = binding.request;
      binding.request = undefined;
      if (!request?.live) return;
      request.live = false;
      for (const url of request.urls) release(url);
    };

    /** Drops what a binding shows and holds: the authored shader again when `restore`. */
    const clear = (binding: Binding, restore: boolean) => {
      supersede(binding);
      if (restore && binding.applied !== '')
        binding.target.applyMaterialMaps(undefined);
      binding.applied = '';
      for (const url of binding.held) release(url);
      binding.held = [];
    };

    /** Brings one binding to the toggles and the scene's quality; a later call supersedes this one. */
    const refresh = async (binding: Binding) => {
      const channels = wantedChannels(
        toggles,
        binding.target.authoredMapChannels()
      );
      if (channels.length === 0) {
        clear(binding, true);
        return;
      }
      binding.generation += 1;
      const generation = binding.generation;
      const current = index ?? (await loadIndex());
      if (closed || generation !== binding.generation) return;
      const normalMethod = toggles.normalMethod ?? 'learned';
      const level = quality();
      const urls = binding.target.materialMapBases().map((base) => {
        const files = layerMapFiles(
          current,
          base,
          channels,
          level,
          normalMethod
        );
        const out: Partial<Record<MaterialMapChannel, string>> = {};
        for (const channel of MATERIAL_MAP_CHANNELS) {
          const path = files[channel];
          if (path !== undefined) out[channel] = urlOf(path);
        }
        return out;
      });
      const key = JSON.stringify(urls);
      // The refresh in flight already loads these maps: it applies them.
      if (binding.request?.live === true && binding.request.key === key) return;
      supersede(binding);
      if (key === binding.applied) return;
      const wanted = urls.flatMap((layer) => Object.values(layer));
      if (wanted.length === 0) {
        clear(binding, true);
        return;
      }
      const request: MapRequest = { key, live: true, urls: wanted };
      binding.request = request;
      const taken = wanted.map((url) => acquire(url));
      pump();
      const results = await Promise.allSettled(
        taken.map((entry) => entry.load)
      );
      // Superseded: its references already went back.
      if (!request.live) return;
      request.live = false;
      binding.request = undefined;
      const decoded = new Map<string, Texture>();
      for (const [at, result] of results.entries()) {
        const url = wanted[at];
        if (url === undefined) continue;
        if (result.status === 'fulfilled') decoded.set(url, result.value);
        else
          log.warn('material map not loaded; the channel stays off', {
            message:
              result.reason instanceof Error
                ? result.reason.message
                : String(result.reason),
            url
          });
      }
      const layers = urls.map((layer) => {
        const bound: Partial<Record<MaterialMapChannel, Texture>> = {};
        for (const channel of MATERIAL_MAP_CHANNELS) {
          const url = layer[channel];
          const texture = url === undefined ? undefined : decoded.get(url);
          if (texture !== undefined) bound[channel] = texture;
        }
        return Object.keys(bound).length === 0 ? undefined : bound;
      });
      binding.target.applyMaterialMaps(
        layers.some((layer) => layer !== undefined) ? layers : undefined
      );
      // The previous maps stayed drawn until now; only then are they given back.
      for (const url of binding.held) release(url);
      binding.held = wanted;
      binding.applied = key;
    };

    /** Runs one refresh, counting it for `idle` and reporting an unexpected error. */
    const run = (binding: Binding) => {
      loading += 1;
      void refresh(binding)
        .catch((error: unknown) => {
          log.error('material map binding failed', {
            message: error instanceof Error ? error.message : String(error)
          });
        })
        .finally(() => {
          loading -= 1;
          settle();
        });
    };

    const handle = {
      /** Unbinds every target of the scene and frees their maps. */
      dispose: () => {
        if (closed) return;
        closed = true;
        for (const binding of bindings) clear(binding, false);
        bindings.clear();
        scenes.delete(handle);
        settle();
      },
      /** Brings every binding to the toggles and the quality. */
      refreshAll: () => {
        if (closed) return;
        for (const binding of bindings) run(binding);
      }
    };
    scenes.add(handle);

    return {
      /** Binds a target; with every channel off nothing loads. */
      bind: (target) => {
        if (closed) return () => undefined;
        const binding: Binding = {
          applied: '',
          generation: 0,
          held: [],
          request: undefined,
          target
        };
        bindings.add(binding);
        // All off: nothing to read, nothing to change.
        if (wantedChannels(toggles, target.authoredMapChannels()).length > 0)
          run(binding);
        return () => {
          if (!bindings.delete(binding)) return;
          clear(binding, true);
        };
      },
      dispose: handle.dispose,
      /** Settles once no binding is loading. */
      idle: () =>
        loading === 0
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              waiting.push(resolve);
            }),
      refresh: handle.refreshAll
    };
  };

  return {
    /** Stops following the toggles and frees every map. */
    dispose: () => {
      unsubscribe();
      for (const open of [...scenes]) open.dispose();
      for (const entry of entries.values()) entry.texture?.dispose();
      entries.clear();
    },
    /** The map files held. */
    held: () => entries.size,
    /** Whether the index was requested. */
    indexRequested: () => indexLoad !== undefined,
    /** The map files requested so far. */
    requests: () => requests,
    scene
  };
};
