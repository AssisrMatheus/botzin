import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

// The renderer-scoped acquisition of every file-backed world texture and shape (ADR 0016; files: `work/texture-contract.md`).
// Every world image decodes through the one `KTX2Loader` of the renderer, standalone or inside a glTF
// (`KHR_texture_basisu`), at every quality including Classic: a file that would decode as WebP, PNG or JPEG is an error,
// never a silent image fallback. The quality setting picks a reviewed-art tier beside the classic file when the pack's
// index lists one, else the original art's lossless Classic sibling, else the pack's own KTX2 choice. Every texture is
// stored top row first (`flipY = false`), the KTX2 orientation (`rd`).
import { createLogger } from '@botzin/log/logger';
import { type GLTF, GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  type ColorSpace,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  type Material,
  NoColorSpace,
  type Object3D,
  RGBAFormat,
  type Texture,
  UnsignedByteType
} from 'three/webgpu';

import type { WorldAssetUrl } from '../assets/world-asset-url.ts';
import type { EventBus } from '../event-bus.ts';
import type { SceneEvent } from '../scenes/scene-definition.ts';

import { GAME_FILES_ROOT, gameFileUrl } from '../assets/game-files.ts';
import { applyPackColorSpace, loadPackTexture } from '../ktx-textures.ts';
import {
  gltfTextureSlots,
  isTextureSwapping,
  replaceTexturePixels
} from './live-textures.ts';
import {
  createMaterialMaps,
  fetchMaterialMapIndex,
  MATERIAL_MAP_SETTINGS,
  type MaterialMapIndex,
  type MaterialMapScene,
  type MaterialMapSettingsSource,
  materialRouteKey,
  tagMaterialSource
} from './material-maps.ts';

const log = createLogger().scope('textures');

/** The texture quality IDs, lowest first; `classic` is the original art. */
export const TEXTURE_QUALITIES = [
  'classic',
  'low',
  'medium',
  'high',
  'ultra'
] as const;

/** Reads the player's texture quality; called once per load, so a change applies to the next scene. */
export type ReadTextureQuality = () => TextureQuality;

/** A texture quality ID. */
export type TextureQuality = (typeof TEXTURE_QUALITIES)[number];

/** A reviewed-art tier: every quality but `classic`. */
export type TextureTier = Exclude<TextureQuality, 'classic'>;

/**
 * The pack's texture index (`texture-variants.json`), keyed by lower-cased route without its leading slash: the routes
 * with a lossless Classic KTX2 sibling (`classic`, `<stem>.classic.ktx2[.glb]`), the image and non-KTX2 shape routes
 * whose pack choice is KTX2 (`ktx2`, `<stem>.ktx2[.glb]`), and the tiers beside each classic route (`tiers`).
 */
export type TextureVariants = Readonly<{
  classic: ReadonlySet<string>;
  ktx2: ReadonlySet<string>;
  tiers: ReadonlyMap<string, ReadonlySet<TextureTier>>;
}>;

/** No index: every file loads as its route names it, so only routes that already name KTX2 load (strict). */
export const NO_TEXTURE_VARIANTS: TextureVariants = {
  classic: new Set(),
  ktx2: new Set(),
  tiers: new Map()
};

const TIERS = new Set<string>(TEXTURE_QUALITIES.slice(1));

/** A world file that has no KTX2 form, or decodes as something a consumer cannot take. */
export class WorldTextureError extends Error {
  override name = 'WorldTextureError';
}

/** Whether `value` is a texture quality ID. */
export const isTextureQuality = (value: unknown): value is TextureQuality =>
  typeof value === 'string' &&
  (TEXTURE_QUALITIES as readonly string[]).includes(value);

/** The extensions a classic texture or shape may carry (`work/texture-contract.md`, "Files on disk"). */
const CLASSIC_EXTENSION = /(?:\.ktx2\.glb|\.glb|\.ktx2|\.webp|\.png)$/u;

/** Normalises a route for the index: no leading slash, lower case (a release stages routes lower-cased). */
const routeKey = (route: string) => route.replace(/^\/+/u, '').toLowerCase();

/** A URL's path, without its query or fragment (a pack URL may carry either). */
const pathOf = (url: string) => url.replace(/[?#].*$/u, '');

/** Whether a URL names a standalone KTX2 texture file. */
export const isKtx2TextureUrl = (url: string) => pathOf(url).endsWith('.ktx2');

/** Reads a string list of the index, each route checked by `valid`. */
const routeList = (
  value: unknown,
  name: string,
  valid: RegExp
): ReadonlySet<string> => {
  if (value === undefined) return new Set();
  if (!Array.isArray(value)) throw new Error(`invalid texture index ${name}`);
  const routes = new Set<string>();
  for (const route of value as unknown[]) {
    if (typeof route !== 'string' || !valid.test(route))
      throw new Error(`invalid ${name} entry: ${String(route)}`);
    routes.add(routeKey(route));
  }
  return routes;
};

/**
 * Parses the pack's texture index (`texture-variants.json`); unknown tiers or routes are an error, never skipped.
 * @param json the parsed document
 * @returns the index
 */
export const parseTextureVariants = (json: unknown): TextureVariants => {
  if (
    typeof json !== 'object' ||
    json === null ||
    !('version' in json) ||
    json.version !== 1 ||
    !('variants' in json) ||
    typeof json.variants !== 'object' ||
    json.variants === null ||
    Array.isArray(json.variants) ||
    !('ktx2' in json)
  ) {
    throw new Error('invalid texture variant index');
  }
  const ktx2 = routeList(
    json.ktx2,
    'KTX2 choice',
    /(?:\.webp|\.png|(?<!\.ktx2)\.glb)$/u
  );
  const classic = routeList(
    'classic' in json ? json.classic : undefined,
    'Classic sibling',
    CLASSIC_EXTENSION
  );
  const tiers = new Map<string, ReadonlySet<TextureTier>>();
  for (const [route, present] of Object.entries(json.variants)) {
    if (
      !CLASSIC_EXTENSION.test(route) ||
      !Array.isArray(present) ||
      !present.every((tier) => typeof tier === 'string' && TIERS.has(tier))
    ) {
      throw new Error(`invalid texture variant entry: ${route}`);
    }
    tiers.set(routeKey(route), new Set(present as TextureTier[]));
  }
  return { classic, ktx2, tiers };
};

/**
 * The tier a quality loads from what is present: the quality itself, else the nearest lower tier, else none (classic).
 * @param present the tiers beside the classic file
 * @param quality the requested quality
 * @returns the tier, or undefined for the classic file
 */
export const pickTier = (
  present: ReadonlySet<TextureTier> | undefined,
  quality: TextureQuality
): TextureTier | undefined => {
  if (present === undefined) return undefined;
  for (let index = TEXTURE_QUALITIES.indexOf(quality); index > 0; index -= 1) {
    const tier = TEXTURE_QUALITIES[index] as TextureTier;
    if (present.has(tier)) return tier;
  }
  return undefined;
};

/**
 * A classic path's tier path: the tier before `.ktx2`, and `.ktx2.glb` for a shape (`sky_01.webp` -> `sky_01.high.ktx2`).
 * `classic` names the original art's lossless KTX2 sibling (`sky_01.classic.ktx2`, `player.classic.ktx2.glb`).
 * @param path a route, pack path or URL path ending in a classic extension
 * @param tier the tier, or `classic` for the Classic sibling
 * @returns the tier path
 */
export const tierPath = (path: string, tier: TextureQuality) =>
  path.replace(
    CLASSIC_EXTENSION,
    `.${tier}.ktx2${path.endsWith('.glb') ? '.glb' : ''}`
  );

/**
 * The pack's own KTX2 choice beside an image or a non-KTX2 shape (`x.webp` -> `x.ktx2`, `x.glb` -> `x.ktx2.glb`);
 * undefined for a path that already names KTX2 (whose glTF images are checked when it loads).
 */
const packKtx2Path = (path: string) => {
  if (/\.(?:webp|png)$/u.test(path))
    return path.replace(/\.(?:webp|png)$/u, '.ktx2');
  if (path.endsWith('.glb') && !path.endsWith('.ktx2.glb'))
    return path.replace(/\.glb$/u, '.ktx2.glb');
  return undefined;
};

/**
 * The URL to load for a game-file URL at a quality: its tier's URL when the index lists one, else its Classic sibling,
 * else the pack's KTX2 choice, else the URL itself. URLs outside the game files root (a lobby pack, a data URL) and URLs
 * that already name a tier are returned as they are.
 * @param url the classic URL (`gameFileUrl(route)`)
 * @param quality the quality
 * @param variants the index
 * @param root the game files root (`GAME_FILES_ROOT`)
 * @returns the URL to fetch
 */
export const resolveTextureUrl = (
  url: string,
  quality: TextureQuality,
  variants: TextureVariants,
  root = GAME_FILES_ROOT
) => {
  if (!url.startsWith(root)) return url;
  const route = url.slice(root.length);
  const key = routeKey(route);
  const tier =
    quality === 'classic'
      ? undefined
      : pickTier(variants.tiers.get(key), quality);
  if (tier !== undefined) return `${root}${tierPath(route, tier)}`;
  if (variants.classic.has(key)) return `${root}${tierPath(route, 'classic')}`;
  const choice = variants.ktx2.has(key) ? packKtx2Path(route) : undefined;
  return choice === undefined ? url : `${root}${choice}`;
};

/**
 * Wraps a lobby pack's path lookup so a path resolves to the best KTX2 file the pack holds: its tier for the quality
 * (nearest lower first), else its Classic sibling, else the pack's KTX2 choice, else the path itself (which a load then
 * rejects unless it is KTX2).
 * @param assetUrl the pack's lookup
 * @param quality the quality
 * @returns the tiered lookup
 */
export const tieredAssetUrl =
  (assetUrl: WorldAssetUrl, quality: TextureQuality): WorldAssetUrl =>
  (path) => {
    if (!CLASSIC_EXTENSION.test(path)) return assetUrl(path);
    for (
      let index = TEXTURE_QUALITIES.indexOf(quality);
      index >= 0;
      index -= 1
    ) {
      const tier = TEXTURE_QUALITIES[index];
      if (tier === undefined) continue;
      const found = assetUrl(tierPath(path, tier));
      if (found !== undefined) return found;
    }
    const choice = packKtx2Path(path);
    return (
      (choice === undefined ? undefined : assetUrl(choice)) ?? assetUrl(path)
    );
  };

/** Fetches this build's texture index; a missing index (a pack staged before tiers) means no variants. */
export const fetchTextureVariants = async (): Promise<TextureVariants> => {
  const response = await fetch(gameFileUrl('texture-variants.json'));
  if (response.status === 404) return NO_TEXTURE_VARIANTS;
  if (!response.ok)
    throw new Error(`texture variant index: ${String(response.status)}`);
  return parseTextureVariants(await response.json());
};

/** How one texture is decoded for its consumer. */
export type WorldTextureOptions = {
  /**
   * The space the consumer samples in. `NoColorSpace` samples the stored bytes as they are (the original's gamma-space
   * blending), whatever the KTX2 DFD says; a colour or linear space is checked against the DFD, then applied.
   * Omitted, the texture keeps what its DFD says.
   */
  readonly colorSpace?: ColorSpace;
};

/** The renderer-scoped texture and shape loader every world consumer reads files through. */
export type WorldTextures = {
  /**
   * Adopts a model another view loaded (a shape source the GPU content cache kept across scenes): this view swaps it with
   * its other textures, and it is brought to this view's quality now (in place, its geometry and animation kept).
   */
  readonly adoptModel: (root: Object3D) => Promise<void>;
  /** Resolves a lobby pack's lookup to the KTX2 files of the current quality. */
  readonly assetUrl: (assetUrl: WorldAssetUrl) => WorldAssetUrl;
  /** Resolves a lobby pack's lookup to the Classic KTX2 files a CPU reads back (`loadData`). */
  readonly dataAssetUrl: (assetUrl: WorldAssetUrl) => WorldAssetUrl;
  /** The URL a game-file data image loads from (`loadData`): its Classic KTX2, never a tier (sync, after `prepare`). */
  readonly dataUrl: (url: string) => string;
  /** Releases the KTX2 transcoder workers; nothing loads afterwards. */
  readonly dispose: () => void;
  /** A glTF loader that decodes `KHR_texture_basisu` with this renderer's KTX2 loader. */
  readonly gltfLoader: () => GLTFLoader;
  /** A scene view's: resolves once no quality swap is running or queued. */
  readonly idle?: () => Promise<void>;
  /** The one KTX2 loader bound to the renderer's device. */
  readonly ktx: KTX2Loader;
  /**
   * Loads a data image a CPU reads back (the terrain light's lumels, an interior's lightmap atlas): the Classic KTX2 file,
   * never a tier, which must be raw 8-bit RGBA (`R8G8B8A8_UNORM`/`_SRGB`, no Basis), so its pixels are a typed array.
   * Returned as data: `NoColorSpace`, top row first, bilinear, level 0 only.
   */
  readonly loadData: (url: string) => Promise<DataTexture>;
  /** Loads a glTF shape at the current quality; every texture it samples must decode from KTX2. */
  readonly loadGltf: (url: string) => Promise<GLTF>;
  /** Loads a KTX2 texture at the current quality, top row first. */
  readonly loadTexture: (
    url: string,
    options?: WorldTextureOptions
  ) => Promise<Texture>;
  /**
   * A scene view's generated-map binder (`material-maps.ts`): the scene's lit world materials bind through it at the
   * view's quality, a quality change re-binds them, and the view's `dispose` frees their maps. Absent on the renderer's
   * view.
   */
  readonly materialMaps?: MaterialMapScene;
  /**
   * The world files that were refused because they have no KTX2 form (or embed a non-KTX2 image), each once, in order.
   * The KTX2-only acceptance reads it (`window.botzin.textures`, e2e): it must stay empty.
   */
  readonly missingKtx2: () => readonly string[];
  /** Parses glTF bytes already fetched (a bundle's preview), refusing any texture that does not decode from KTX2. */
  readonly parseGltf: (data: ArrayBuffer, directory: string) => Promise<GLTF>;
  /** Reads the texture index once; loads await it, so calling it early only overlaps the fetch. */
  readonly prepare: () => Promise<void>;
  /** The quality loads read: the setting's accessor, or the quality a `scene` view fixed. */
  readonly quality: () => TextureQuality;
  /**
   * A view for one scene: the same loader and index with the quality read once now, so a setting changed while the scene
   * loads cannot mix tiers in it; only its `setQuality` changes it. It tracks every texture and model it loads, and its
   * `dispose` (the scene's teardown) stops their swaps; the renderer's loader keeps the transcoder.
   * @param events the scene's bus, which each swap reports on (`asset:request` in the `prefetch` lane, then
   *   `asset:ready`, or `asset:failed` with an `AbortError` cause when a newer quality superseded it)
   */
  readonly scene: (events?: EventBus<SceneEvent>) => WorldTextures;
  /**
   * A scene view's live quality change: every texture and model it loaded is swapped in place to `level`, each as its
   * file decodes (two at a time, newest first), the old pixels drawn until then. The same level again does nothing; a
   * later level supersedes queued and running loads (their results are freed). Absent on the renderer's view.
   */
  readonly setQuality?: (level: TextureQuality) => void;
  /** The URL a game-file URL loads at the current quality (sync; the classic route until `prepare` resolved). */
  readonly url: (url: string) => string;
};

/**
 * The textures of a glTF that do not decode from KTX2: each without a `KHR_texture_basisu` source (which the loader takes
 * over any WebP, PNG or JPEG fallback). A file name says nothing (the first pack's `.ktx2.glb` files embed WebP).
 * @param json the glTF document (`gltf.parser.json`)
 * @returns the indices of the image-decoded textures
 */
export const nonKtx2Textures = (json: unknown) => {
  const textures =
    (
      json as {
        readonly textures?: readonly {
          readonly extensions?: Readonly<Record<string, unknown>>;
        }[];
      }
    ).textures ?? [];
  const found: number[] = [];
  for (const [index, texture] of textures.entries())
    if (texture.extensions?.KHR_texture_basisu === undefined) found.push(index);
  return found;
};

/**
 * Whether every texture a glTF samples decodes from KTX2.
 * @param gltf the loaded asset
 * @returns true when no texture decodes as an image
 */
export const imagesAreKtx2 = (gltf: GLTF) =>
  nonKtx2Textures(gltf.parser.json).length === 0;

/** The glTF image a texture index samples: its KTX2 source first, then a WebP or plain one. */
const imageOfTexture = (json: unknown, index: number) => {
  const document = json as {
    readonly images?: readonly { readonly name?: unknown }[];
    readonly textures?: readonly {
      readonly extensions?: Readonly<
        Record<string, undefined | { readonly source?: unknown }>
      >;
      readonly source?: unknown;
    }[];
  };
  const entry = document.textures?.[index];
  const source =
    entry?.extensions?.KHR_texture_basisu?.source ??
    entry?.extensions?.EXT_texture_webp?.source ??
    entry?.source;
  const name =
    typeof source === 'number' ? document.images?.[source]?.name : undefined;
  return typeof name === 'string' ? name.toLowerCase() : undefined;
};

/**
 * Tags every texture of a loaded glTF with its model route and glTF image name, so a material sampling it can find its
 * generated maps (`material-maps.ts`).
 * @param gltf the loaded asset
 * @param classic the classic URL the consumer asked for
 */
export const tagGltfSources = (gltf: GLTF, classic: string) => {
  const route = materialRouteKey(classic);
  for (const [index, textures] of gltfTextureSlots(gltf)) {
    const image = imageOfTexture(gltf.parser.json, index);
    if (image === undefined) continue;
    for (const texture of textures)
      tagMaterialSource(texture, { image, route });
  }
};

/** Whether a texture is raw (uncompressed) data from a KTX2 file. */
const isRaw = (texture: Texture): texture is DataTexture =>
  (texture as Partial<DataTexture>).isDataTexture === true;

/**
 * Gives a raw single-level KTX2 colour texture what a decoded image had (`TextureLoader`): linear filtering and a mip
 * chain the GPU generates. The loader marks raw data nearest-filtered and lists its one level as a mip, which would stop
 * the WebGPU backend generating the rest. A raw file with its own chain keeps it; a compressed texture is left as is.
 */
const asImageSampled = (texture: Texture) => {
  if (!isRaw(texture)) return;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  if (texture.mipmaps.length <= 1) {
    texture.mipmaps = [];
    texture.generateMipmaps = true;
  }
};

/** Gives the raw textures of a loaded glTF their generated mip chains (`asImageSampled`); samplers stay the file's. */
const sampleGltfImages = (gltf: GLTF) => {
  for (const textures of gltfTextureSlots(gltf).values())
    for (const texture of textures)
      if (isRaw(texture) && texture.mipmaps.length <= 1) {
        texture.mipmaps = [];
        texture.generateMipmaps = true;
        texture.needsUpdate = true;
      }
};

/** What `createWorldTextures` needs; the setting and index readers are injected so tests need no page. */
export type WorldTexturesOptions = {
  /** Reads the generated material map index (`material-maps.json`); only once a channel is on. */
  readonly fetchMaterialMaps?: () => Promise<MaterialMapIndex>;
  readonly fetchVariants?: () => Promise<TextureVariants>;
  readonly ktx: KTX2Loader;
  /** Loads one glTF through the renderer's KTX2 loader; a fresh `GLTFLoader` by default. */
  readonly loadGltfFile?: (url: string) => Promise<GLTF>;
  /** Loads one KTX2 texture; `loadPackTexture` on the renderer's loader by default. */
  readonly loadKtx2?: (url: string) => Promise<Texture>;
  /** The generated material map toggles; the internal settings module by default. */
  readonly materialMapSettings?: MaterialMapSettingsSource;
  readonly readQuality?: ReadTextureQuality;
};

/** The classic quality: what a page without the setting loads. */
export const CLASSIC_QUALITY: ReadTextureQuality = () => 'classic';

/** One swappable asset: its classic URL, the file it shows now, and the file a swap is loading for it. */
type LiveAsset = {
  readonly classic: string;
  current: string;
  /** Bumped whenever the wanted file changes; a load that finds it changed is stale. */
  generation: number;
  /** The file a running or queued swap brings it to. */
  loading: string | undefined;
  /** The view whose swap it is running or waiting for; only that view's teardown cancels it. */
  owner: object | undefined;
};

/** A loaded glTF whose textures a scene view can swap, by glTF texture index. */
type LiveModel = LiveAsset & {
  readonly kind: 'model';
  readonly slots: ReadonlyMap<number, Set<Texture>>;
};

/** A standalone texture a scene view can swap. */
type LiveTexture = LiveAsset & {
  readonly kind: 'texture';
  readonly options: WorldTextureOptions;
  readonly texture: Texture;
};

/**
 * The swappable models by scene root, across views: the GPU content cache keeps a shape's source across scenes, and the
 * next scene's view adopts it (`adoptModel`) and brings it to its own quality.
 */
const liveModels = new WeakMap<Object3D, LiveModel>();

/** Swaps decoding at once per scene view: a quality change streams in without flooding the transcoder or the GPU. */
const SWAP_CONCURRENCY = 2;

/** The cause a superseded or abandoned swap reports (`asset:failed`). */
const superseded = (name: string) => {
  const error = new Error(`${name}: replaced by a newer texture quality`);
  error.name = 'AbortError';
  return error;
};

/**
 * Frees everything a replacement glTF created (geometries, materials, textures, skeletons), never a texture's pixels a
 * live texture took (`replaceTexturePixels` moved its source; the GPU never saw the replacement's own objects).
 */
const releaseGltf = (gltf: GLTF) => {
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  for (const [object] of gltf.parser.associations) {
    if ((object as Partial<Material>).isMaterial === true)
      materials.add(object as Material);
    if ((object as Partial<Texture>).isTexture === true)
      textures.add(object as Texture);
  }
  for (const scene of gltf.scenes)
    scene.traverse((node) => {
      const mesh = node as {
        geometry?: { dispose: () => void };
        material?: Material | Material[];
        skeleton?: { dispose: () => void };
      };
      mesh.geometry?.dispose();
      mesh.skeleton?.dispose();
      const material = mesh.material;
      if (material !== undefined)
        for (const entry of Array.isArray(material) ? material : [material])
          materials.add(entry);
    });
  for (const material of materials) material.dispose();
  for (const texture of textures) texture.dispose();
};

/**
 * Creates the renderer's texture loader. A failed tier index is reported once and leaves every load on its classic route
 * (which then loads only when it names KTX2); a file the index names but the pack lacks is a load error, never a
 * fallback.
 */
export const createWorldTextures = ({
  fetchMaterialMaps = fetchMaterialMapIndex,
  fetchVariants = fetchTextureVariants,
  ktx,
  loadGltfFile,
  loadKtx2 = (url) => loadPackTexture(ktx, url),
  materialMapSettings = MATERIAL_MAP_SETTINGS,
  readQuality = CLASSIC_QUALITY
}: WorldTexturesOptions): WorldTextures => {
  let variants: TextureVariants = NO_TEXTURE_VARIANTS;
  // The generated maps share the KTX2 loader; nothing is fetched while every channel is off.
  const materialMaps = createMaterialMaps({
    fetchIndex: fetchMaterialMaps,
    /** Decodes one map file, refusing anything but KTX2. */
    loadKtx2: async (url) => {
      if (!isKtx2TextureUrl(url))
        throw new WorldTextureError(
          `${url}: material maps load only from KTX2`
        );
      return loadKtx2(url);
    },
    settings: materialMapSettings
  });
  let pending: Promise<void> | undefined;
  let disposed = false;
  const missing = new Set<string>();

  /** Fetches the index once; later calls share the same promise. */
  const prepare = () => {
    pending ??= fetchVariants().then(
      (index) => {
        variants = index;
      },
      (error: unknown) => {
        log.error('texture index not loaded; only KTX2 routes will load', {
          message: error instanceof Error ? error.message : String(error)
        });
      }
    );
    return pending;
  };

  /** A fresh glTF loader decoding through this renderer's KTX2 loader. */
  const gltfLoader = () => new GLTFLoader().setKTX2Loader(ktx);
  /** Loads one glTF file. */
  const readGltf =
    loadGltfFile ?? ((url: string) => gltfLoader().loadAsync(url));

  /** Records and returns the refusal of a world file that has no KTX2 form. */
  const refuse = (classic: string, resolved: string, detail: string) => {
    if (!missing.has(resolved)) {
      missing.add(resolved);
      log.error('world file without KTX2 refused', {
        classic,
        detail,
        url: resolved
      });
    }
    return new WorldTextureError(
      `${resolved}: ${detail} (requested as ${classic}); world images load only from KTX2`
    );
  };

  /** Checks a loaded glTF's textures and gives its raw images their mip chains. */
  const checkGltf = (gltf: GLTF, classic: string, resolved: string) => {
    const images = nonKtx2Textures(gltf.parser.json);
    if (images.length > 0)
      throw refuse(
        classic,
        resolved,
        `glTF textures ${images.join(', ')} have no KHR_texture_basisu source`
      );
    sampleGltfImages(gltf);
    return gltf;
  };

  /** Loads a KTX2 texture, refusing any other file. */
  const loadKtx2File = async (classic: string, resolved: string) => {
    if (!isKtx2TextureUrl(resolved))
      throw refuse(classic, resolved, 'no KTX2 file in the pack');
    const texture = await loadKtx2(resolved);
    // KTX2 is stored top row first and three never flips a compressed upload; a raw upload matches it.
    texture.flipY = false;
    return texture;
  };

  /** Decodes a world texture file for its consumer (sampling and colour-space check). */
  const decodeTexture = async (
    classic: string,
    resolved: string,
    options: WorldTextureOptions
  ) => {
    const texture = await loadKtx2File(classic, resolved);
    asImageSampled(texture);
    const expected = options.colorSpace;
    if (expected === NoColorSpace) texture.colorSpace = NoColorSpace;
    else if (expected !== undefined) {
      try {
        applyPackColorSpace(texture, expected);
      } catch (error) {
        texture.dispose();
        throw new WorldTextureError(
          `${resolved}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    return texture;
  };

  /** Registers a loaded glTF as swappable under every scene root it has. */
  const registerModel = (gltf: GLTF, classic: string, resolved: string) => {
    const slots = gltfTextureSlots(gltf);
    const model: LiveModel = {
      classic,
      current: resolved,
      generation: 0,
      kind: 'model',
      loading: undefined,
      owner: undefined,
      slots
    };
    for (const set of slots.values())
      for (const texture of set) {
        /** Drops a texture its owner disposed for good from the swaps. */
        const forget = () => {
          if (isTextureSwapping(texture)) return;
          set.delete(texture);
          texture.removeEventListener('dispose', forget);
        };
        texture.addEventListener('dispose', forget);
      }
    for (const scene of gltf.scenes) liveModels.set(scene, model);
    return model;
  };

  /**
   * The loader at a quality reader. `owner` views release the transcoder; a scene view (`live`) tracks what it loads so
   * `setQuality` can swap it, and reports each swap on `events`.
   */
  const view = (
    readViewQuality: ReadTextureQuality,
    owner: boolean,
    live?: { events?: EventBus<SceneEvent> }
  ): WorldTextures => {
    let fixed: TextureQuality | undefined;
    let closed = false;
    /** This view's identity on the swaps it owns. */
    const token = {};
    const textures = new Set<LiveTexture>();
    const models = new Set<LiveModel>();
    /** The view's quality: the one `setQuality` set, else its reader. */
    const quality = () => fixed ?? readViewQuality();
    /** The scene's generated-map binder, at the view's quality. */
    const mapScene =
      live === undefined ? undefined : materialMaps.scene(quality);
    /** The URL a classic game-file URL loads at this view's quality. */
    const url = (classic: string) =>
      resolveTextureUrl(classic, quality(), variants);

    /** Reports one swap on the scene's event bus (a live view only). */
    const emit = (event: SceneEvent) => {
      if (!closed) live?.events?.emit(event);
    };

    /** Whether a swap's load is still wanted when it arrives. */
    const current = (asset: LiveAsset, generation: number) =>
      !closed && generation === asset.generation;

    /** Ends a swap that is no longer wanted. */
    const drop = (asset: LiveAsset) => {
      emit({
        cause: superseded(asset.classic),
        name: asset.classic,
        type: 'asset:failed'
      });
    };

    /** Ends a swap that failed; the previous file stays. */
    const fail = (asset: LiveAsset, target: string, error: unknown) => {
      const cause = error instanceof Error ? error : new Error(String(error));
      log.warn('texture quality swap failed; the previous file stays', {
        classic: asset.classic,
        message: cause.message,
        url: target
      });
      emit({ cause, name: asset.classic, type: 'asset:failed' });
    };

    /** Gives one standalone texture the pixels of `target`; the old ones stay drawn until the new file decoded. */
    const swapTexture = async (
      entry: LiveTexture,
      target: string,
      generation: number
    ) => {
      const next = await decodeTexture(entry.classic, target, entry.options);
      if (!current(entry, generation) || !textures.has(entry)) {
        next.dispose();
        drop(entry);
        return;
      }
      replaceTexturePixels(entry.texture, next);
      if (entry.options.colorSpace === undefined)
        entry.texture.colorSpace = next.colorSpace;
      // The replacement object was never drawn; the live texture holds its pixels now.
      next.dispose();
      entry.current = target;
      emit({ name: entry.classic, type: 'asset:ready' });
    };

    /**
     * Gives one model's live textures the pixels of `target`'s textures, all at once when every one decoded; geometry,
     * materials and animation state are kept. The replacement glTF is freed on every path.
     */
    const swapModel = async (
      model: LiveModel,
      target: string,
      generation: number
    ) => {
      const gltf = await readGltf(target);
      try {
        checkGltf(gltf, model.classic, target);
        const count =
          (gltf.parser.json as { textures?: unknown[] }).textures?.length ?? 0;
        const indices = [...model.slots.keys()];
        const missingIndex = indices.find((index) => index >= count);
        if (missingIndex !== undefined)
          throw new WorldTextureError(
            `${target}: has ${String(count)} textures; ${model.classic} uses texture ${String(missingIndex)}`
          );
        const next = await Promise.all(
          indices.map(
            (index) =>
              gltf.parser.getDependency('texture', index) as Promise<Texture>
          )
        );
        if (!current(model, generation)) {
          drop(model);
          return;
        }
        for (const [at, index] of indices.entries()) {
          const replacement = next[at];
          if (replacement === undefined) continue;
          for (const texture of model.slots.get(index) ?? [])
            replaceTexturePixels(texture, replacement);
        }
        model.current = target;
        emit({ name: model.classic, type: 'asset:ready' });
      } finally {
        releaseGltf(gltf);
      }
    };

    /** Runs one asset's swap to `target`, reporting it. */
    const run = async (asset: LiveModel | LiveTexture, target: string) => {
      const { generation } = asset;
      emit({ lane: 'prefetch', name: asset.classic, type: 'asset:request' });
      try {
        await (asset.kind === 'texture'
          ? swapTexture(asset, target, generation)
          : swapModel(asset, target, generation));
      } catch (error) {
        if (current(asset, generation)) fail(asset, target, error);
        else drop(asset);
      } finally {
        if (asset.generation === generation) asset.loading = undefined;
      }
    };

    /** Swaps waiting for a decode slot, newest request first; each reads the view's quality when it starts. */
    const queue: (LiveModel | LiveTexture)[] = [];
    let running = 0;
    /** `setQuality` calls waiting for the index before they queue their swaps. */
    let starting = 0;
    const waiting: (() => void)[] = [];
    /** Whether no swap is running, queued or about to be queued. */
    const settled = () =>
      running === 0 && starting === 0 && (queue.length === 0 || closed);

    /** Starts queued swaps while a slot is free; wakes `idle` waiters when none is left. */
    const pump = () => {
      while (running < SWAP_CONCURRENCY && queue.length > 0 && !closed) {
        const asset = queue.pop();
        if (asset === undefined) break;
        const target = asset.loading;
        if (target === undefined) continue;
        running += 1;
        void run(asset, target).finally(() => {
          running -= 1;
          pump();
        });
      }
      if (settled()) for (const wake of waiting.splice(0)) wake();
    };

    /**
     * Points an asset at this view's quality: nothing when it shows or is already loading that file; otherwise its
     * running load goes stale, any queued one is replaced, and a new swap is queued.
     */
    const want = (asset: LiveModel | LiveTexture) => {
      const target = url(asset.classic);
      if (asset.loading === target) return;
      if (asset.loading === undefined && asset.current === target) return;
      asset.generation += 1;
      const queued = queue.indexOf(asset);
      if (queued >= 0) queue.splice(queued, 1);
      if (asset.current === target) {
        asset.loading = undefined;
        return;
      }
      asset.loading = target;
      asset.owner = token;
      queue.push(asset);
    };

    return {
      /** Adopts a cached model into this view and brings it to the view's quality. */
      adoptModel: async (root) => {
        const model = liveModels.get(root);
        if (model === undefined || closed) return;
        if (live !== undefined) models.add(model);
        await prepare();
        const target = url(model.classic);
        if (model.current === target && model.loading === undefined) return;
        // Part of this scene's load: run now, outside the background queue, superseding any other view's swap.
        model.generation += 1;
        model.loading = target;
        model.owner = token;
        await run(model, target);
      },
      /** Tiers a lobby pack lookup at this view's quality. */
      assetUrl: (assetUrl) => tieredAssetUrl(assetUrl, quality()),
      /** Resolves a lobby pack lookup to Classic KTX2 files. */
      dataAssetUrl: (assetUrl) => tieredAssetUrl(assetUrl, 'classic'),
      /** Resolves a game-file URL to its Classic KTX2. */
      dataUrl: (classic) => resolveTextureUrl(classic, 'classic', variants),
      /**
       * The renderer's view terminates the transcoder workers once. A scene view stops its swaps: loads in flight are
       * dropped when they arrive, and nothing it loaded is swapped again (its owners free the textures).
       */
      dispose: () => {
        if (live !== undefined && !closed) {
          closed = true;
          mapScene?.dispose();
          queue.length = 0;
          for (const asset of [...textures, ...models])
            if (asset.owner === token) {
              asset.generation += 1;
              asset.loading = undefined;
              asset.owner = undefined;
            }
          textures.clear();
          models.clear();
          pump();
        }
        if (!owner || disposed) return;
        disposed = true;
        materialMaps.dispose();
        ktx.dispose();
      },
      gltfLoader,
      ktx,
      /** Loads the Classic raw KTX2 file and checks it holds 8-bit RGBA pixels. */
      loadData: async (classic) => {
        await prepare();
        const resolved = resolveTextureUrl(classic, 'classic', variants);
        const texture = await loadKtx2File(classic, resolved);
        const data = (texture.image as null | { data?: unknown })?.data;
        if (
          !(texture instanceof DataTexture) ||
          texture.format !== RGBAFormat ||
          texture.type !== UnsignedByteType ||
          !(data instanceof Uint8Array)
        ) {
          texture.dispose();
          throw refuse(
            classic,
            resolved,
            'a CPU-read data image must be raw 8-bit RGBA KTX2 (no Basis)'
          );
        }
        // Data, not colour: the stored bytes of level 0, bilinear, no mip chain (the consumers' lightmap sampling).
        texture.colorSpace = NoColorSpace;
        texture.mipmaps = [];
        texture.generateMipmaps = false;
        texture.magFilter = LinearFilter;
        texture.minFilter = LinearFilter;
        texture.needsUpdate = true;
        return texture;
      },
      /** Loads the shape at its resolved URL, refuses image-decoded textures and tracks it for quality swaps. */
      loadGltf: async (classic) => {
        await prepare();
        const resolved = url(classic);
        const gltf = checkGltf(await readGltf(resolved), classic, resolved);
        tagGltfSources(gltf, classic);
        const model = registerModel(gltf, classic, resolved);
        if (live !== undefined && !closed) {
          models.add(model);
          // The quality changed while it loaded: it joins the swaps of the new one.
          want(model);
          pump();
        }
        return gltf;
      },
      /** Loads the texture at its resolved URL, top row first, in the consumer's colour space; a scene view tracks it. */
      loadTexture: async (classic, options = {}) => {
        await prepare();
        const resolved = url(classic);
        const texture = await decodeTexture(classic, resolved, options);
        tagMaterialSource(texture, { route: materialRouteKey(classic) });
        if (live !== undefined && !closed) {
          const entry: LiveTexture = {
            classic,
            current: resolved,
            generation: 0,
            kind: 'texture',
            loading: undefined,
            options,
            owner: undefined,
            texture
          };
          textures.add(entry);
          /** Drops a texture its owner disposed for good from the swaps. */
          const forget = () => {
            if (isTextureSwapping(texture)) return;
            textures.delete(entry);
            texture.removeEventListener('dispose', forget);
          };
          texture.addEventListener('dispose', forget);
          // The quality changed while it loaded: it joins the swaps of the new one.
          want(entry);
          pump();
        }
        return texture;
      },
      ...(mapScene === undefined ? {} : { materialMaps: mapScene }),
      /** The world files refused so far. */
      missingKtx2: () => [...missing],
      /** Parses the bytes and refuses image-decoded textures. */
      parseGltf: async (data, directory) =>
        checkGltf(
          await gltfLoader().parseAsync(data, directory),
          directory,
          directory
        ),
      prepare,
      quality,
      /** A view whose quality is read once, now, and changes only through its `setQuality`. */
      scene: (events) => {
        const at = quality();
        return view(() => at, false, events === undefined ? {} : { events });
      },
      ...(live === undefined
        ? {}
        : {
            /** Resolves once no swap is running or queued (tests, the debug seam). */
            idle: () =>
              settled()
                ? Promise.resolve()
                : new Promise<void>((resolve) => {
                    waiting.push(resolve);
                  }),
            /** Queues a swap of every texture and model this view loaded whose file differs at `level`. */
            setQuality: (level: TextureQuality) => {
              if (closed || level === quality()) return;
              fixed = level;
              starting += 1;
              void prepare().then(() => {
                starting -= 1;
                if (!closed) {
                  for (const entry of textures) want(entry);
                  for (const model of models) want(model);
                  // The generated maps follow the quality; the previous maps stay bound until the new ones decode.
                  mapScene?.refresh();
                }
                pump();
              });
            }
          }),
      url
    };
  };

  return view(readQuality, true);
};
