// spec: docs/specs/game/engine/scene-levers.md#generated-material-maps
import { describe, expect, test } from 'bun:test';
import { CompressedTexture, NoColorSpace, type Texture } from 'three/webgpu';

import type { TextureQuality } from './world-textures.ts';

import {
  createMaterialMaps,
  MAP_CONCURRENCY,
  MATERIAL_MAPS_OFF,
  type MaterialMapChannel,
  type MaterialMapLayer,
  type MaterialMapSettingsSource,
  type MaterialMapTarget,
  type MaterialMapToggles,
  materialRouteKey,
  parseMaterialMapIndex,
  pickMapFile,
  tagMaterialSource
} from './material-maps.ts';

const ROOT = '/__dev/';

/** The fixture index: a loose terrain layer, a model with two images, and a source listed at every quality. */
const INDEX_JSON = {
  loose: { 'textures/detail1.png': 'data/terrains/detail1.png' },
  models: {
    'interiors/buildings/building_a/bda': {
      'alg-brick': 'data/interiors/alg-brick.png',
      concret3: 'data/interiors/concret3.png'
    }
  },
  sources: {
    'data/interiors/alg-brick.png': {
      height: { classic: 'material-maps/alg-brick.height.ktx2' },
      normal: {
        classic: 'material-maps/alg-brick.normal.classic.ktx2',
        high: 'material-maps/alg-brick.normal.high.ktx2',
        low: 'material-maps/alg-brick.normal.classic.ktx2'
      },
      roughness: { classic: 'material-maps/alg-brick.roughness.ktx2' },
      sobel: { classic: 'material-maps/alg-brick.sobel.ktx2' }
    },
    'data/interiors/concret3.png': {
      normal: { classic: 'material-maps/concret3.normal.ktx2' }
    },
    'data/terrains/detail1.png': {
      normal: { classic: 'material-maps/detail1.normal.ktx2' },
      roughness: { classic: 'material-maps/detail1.roughness.ktx2' }
    }
  },
  version: 1
};

/** Toggles a test flips, published synchronously like `material-map-settings.ts`. */
const toggles = (initial: Partial<MaterialMapToggles> = {}) => {
  let state: MaterialMapToggles = { ...MATERIAL_MAPS_OFF, ...initial };
  const listeners = new Set<(next: MaterialMapToggles) => void>();
  const source: MaterialMapSettingsSource = {
    /** Reads the current toggles. */
    read: () => state,
    /** Follows the toggles until unsubscribed. */
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
  return {
    /** Changes the state and notifies the subscribers. */
    set: (next: Partial<MaterialMapToggles>) => {
      state = { ...state, ...next };
      for (const listener of listeners) listener(state);
    },
    source
  };
};

/** A KTX2 loader whose decodes the test settles one by one. */
const deferredLoader = () => {
  const requested: string[] = [];
  const pending = new Map<string, (texture: Texture) => void>();
  const textures = new Map<string, Texture>();
  const disposed: string[] = [];
  return {
    disposed,
    /** Settles every request started so far. */
    finishAll: () => {
      for (const [url, resolve] of [...pending]) {
        pending.delete(url);
        const texture = new CompressedTexture([], 4, 4);
        texture.addEventListener('dispose', () => disposed.push(url));
        textures.set(url, texture);
        resolve(texture);
      }
    },
    /** Starts one decode. */
    load: (url: string) => {
      requested.push(url);
      return new Promise<Texture>((resolve) => {
        pending.set(url, resolve);
      });
    },
    pending,
    requested,
    textures
  };
};

/** Lets every settled promise run its continuations. */
const flush = async () => {
  for (let round = 0; round < 10; round += 1) await Promise.resolve();
};

/** A target over one tagged base, recording what was applied. */
const target = (
  tag: undefined | { image?: string; route: string },
  authored: readonly MaterialMapChannel[] = []
) => {
  const base = new CompressedTexture([], 4, 4);
  if (tag !== undefined) tagMaterialSource(base, tag);
  const applied: (readonly (MaterialMapLayer | undefined)[] | undefined)[] = [];
  const value: MaterialMapTarget = {
    /** Records the layers bound. */
    applyMaterialMaps: (layers) => {
      applied.push(layers);
    },
    /** The fixture's authored channels. */
    authoredMapChannels: () => new Set(authored),
    /** The tagged base. */
    materialMapBases: () => [base]
  };
  return { applied, value };
};

const BRICK = {
  image: 'alg-brick',
  route: 'interiors/buildings/building_a/bda'
};

describe('the generated material map index', () => {
  test('routes lose their transport prefix, tier and extension, but keep a kept source extension', () => {
    expect(materialRouteKey('/__dev/Player/Bot01/player.ktx2.glb', ROOT)).toBe(
      'player/bot01/player'
    );
    expect(
      materialRouteKey('/__dev/textures/detail1.png.high.ktx2?x=1', ROOT)
    ).toBe('textures/detail1.png');
    expect(materialRouteKey('/__dev/textures/detail1.webp', ROOT)).toBe(
      'textures/detail1'
    );
    expect(
      materialRouteKey(
        'https://cdn.example/v1/game/files/interiors/pier.classic.ktx2.glb',
        ROOT
      )
    ).toBe('interiors/pier');
    expect(
      materialRouteKey('/lobby/world/data/shapes/scene/tree.glb', ROOT)
    ).toBe('data/shapes/scene/tree');
  });

  test('index route keys are stored as written (lower case), never normalized again', () => {
    const index = parseMaterialMapIndex(INDEX_JSON);
    expect(index.loose.get('textures/detail1.png')).toBe(
      'data/terrains/detail1.png'
    );
    expect(
      index.models.get('interiors/buildings/building_a/bda')?.get('alg-brick')
    ).toBe('data/interiors/alg-brick.png');
  });

  test('a malformed index is an error, never skipped', () => {
    expect(() => parseMaterialMapIndex({ version: 2 })).toThrow();
    for (const path of ['/abs.ktx2', 'https://x/a.ktx2', '../up.ktx2', 'a.png'])
      expect(() =>
        parseMaterialMapIndex({
          sources: { a: { normal: { classic: path } } },
          version: 1
        })
      ).toThrow();
    expect(() =>
      parseMaterialMapIndex({
        sources: { a: { normal: { epic: 'a.ktx2' } } },
        version: 1
      })
    ).toThrow();
  });

  test('a quality takes its file, else the nearest lower one', () => {
    const files = new Map<TextureQuality, string>([
      ['classic', 'c.ktx2'],
      ['high', 'h.ktx2'],
      ['low', 'l.ktx2']
    ]);
    expect(pickMapFile(files, 'ultra')).toBe('h.ktx2');
    expect(pickMapFile(files, 'medium')).toBe('l.ktx2');
    expect(pickMapFile(files, 'classic')).toBe('c.ktx2');
    expect(pickMapFile(new Map([['high', 'h.ktx2']]), 'low')).toBe('h.ktx2');
  });
});

describe('the generated material map binder', () => {
  /** A loader over the fixture index with counted index fetches. */
  const setup = (initial: Partial<MaterialMapToggles> = {}) => {
    const settings = toggles(initial);
    const loader = deferredLoader();
    let fetches = 0;
    const maps = createMaterialMaps({
      /** Serves the fixture index and counts the fetches. */
      fetchIndex: () => {
        fetches += 1;
        return Promise.resolve(parseMaterialMapIndex(INDEX_JSON));
      },
      loadKtx2: loader.load,
      settings: settings.source,
      /** Maps a path under the dev root. */
      urlOf: (path) => `${ROOT}${path}`
    });
    return {
      /** How many times the index was fetched. */
      fetches: () => fetches,
      loader,
      maps,
      settings
    };
  };

  test('with every channel off nothing is fetched, not even the index, and nothing changes', async () => {
    const { fetches, loader, maps } = setup();
    const scene = maps.scene(() => 'classic');
    const brick = target(BRICK);
    scene.bind(brick.value);
    await flush();
    expect(fetches()).toBe(0);
    expect(maps.indexRequested()).toBe(false);
    expect(loader.requested).toEqual([]);
    expect(brick.applied).toEqual([]);
  });

  test('only enabled channels load; a channel the source authored is never requested', async () => {
    const { loader, maps, settings } = setup();
    const scene = maps.scene(() => 'classic');
    const brick = target(BRICK, ['height']);
    scene.bind(brick.value);
    settings.set({ height: true, normal: true });
    await flush();
    expect(loader.requested).toEqual([
      `${ROOT}material-maps/alg-brick.normal.classic.ktx2`
    ]);
    loader.finishAll();
    await scene.idle();
    const layer = brick.applied.at(-1)?.[0];
    expect(layer?.normal).toBe(
      loader.textures.get(`${ROOT}material-maps/alg-brick.normal.classic.ktx2`)
    );
    expect(layer?.height).toBeUndefined();
    expect(layer?.roughness).toBeUndefined();
    // Maps are linear data, top row first.
    expect(layer?.normal?.colorSpace).toBe(NoColorSpace);
    expect(layer?.normal?.flipY).toBe(false);
  });

  test('the Sobel normal method loads only the Sobel file', async () => {
    const { loader, maps } = setup({ normal: true, normalMethod: 'sobel' });
    const scene = maps.scene(() => 'classic');
    scene.bind(target(BRICK).value);
    await flush();
    expect(loader.requested).toEqual([
      `${ROOT}material-maps/alg-brick.sobel.ktx2`
    ]);
  });

  test('targets sampling one source share one texture; switching off restores the authored shader and frees it', async () => {
    const { loader, maps, settings } = setup({ roughness: true });
    const scene = maps.scene(() => 'classic');
    const terrain = target({ route: 'textures/detail1.png' });
    const twin = target({ route: 'textures/detail1.png' });
    scene.bind(terrain.value);
    scene.bind(twin.value);
    await flush();
    loader.finishAll();
    await scene.idle();
    expect(loader.requested).toEqual([
      `${ROOT}material-maps/detail1.roughness.ktx2`
    ]);
    expect(terrain.applied.at(-1)?.[0]?.roughness).toBe(
      twin.applied.at(-1)?.[0]?.roughness
    );
    expect(maps.held()).toBe(1);
    settings.set({ roughness: false });
    await scene.idle();
    expect(terrain.applied.at(-1)).toBeUndefined();
    expect(twin.applied.at(-1)).toBeUndefined();
    expect(maps.held()).toBe(0);
    expect(loader.disposed).toEqual([
      `${ROOT}material-maps/detail1.roughness.ktx2`
    ]);
  });

  test('an untagged or unlisted base binds nothing', async () => {
    const { loader, maps } = setup({ normal: true });
    const scene = maps.scene(() => 'classic');
    const none = target(undefined);
    const other = target({ image: 'x', route: 'shapes/unknown' });
    scene.bind(none.value);
    scene.bind(other.value);
    await scene.idle();
    expect(loader.requested).toEqual([]);
    expect(none.applied).toEqual([]);
  });

  test(`at most ${String(MAP_CONCURRENCY)} files decode at once; a queued file nobody wants is never requested`, async () => {
    const { loader, maps, settings } = setup({
      height: true,
      normal: true,
      roughness: true
    });
    const scene = maps.scene(() => 'classic');
    scene.bind(target(BRICK).value);
    scene.bind(target({ image: 'concret3', route: BRICK.route }).value);
    await flush();
    expect(loader.requested.length).toBe(MAP_CONCURRENCY);
    settings.set({ height: false, normal: false, roughness: false });
    loader.finishAll();
    await scene.idle();
    expect(loader.requested.length).toBe(MAP_CONCURRENCY);
    expect(maps.held()).toBe(0);
    expect(maps.requests()).toBe(MAP_CONCURRENCY);
  });

  test('a quality change swaps the maps once decoded; a superseded load is never applied', async () => {
    const { loader, maps } = setup({ normal: true });
    let quality: TextureQuality = 'classic';
    const scene = maps.scene(() => quality);
    const brick = target(BRICK);
    scene.bind(brick.value);
    await flush();
    loader.finishAll();
    await scene.idle();
    const classic = brick.applied.at(-1)?.[0]?.normal;
    expect(classic).toBeDefined();

    quality = 'ultra';
    scene.refresh();
    await flush();
    // Superseded before it decoded: back to classic, which is already applied.
    quality = 'classic';
    scene.refresh();
    loader.finishAll();
    await scene.idle();
    expect(brick.applied.length).toBe(1);
    expect(loader.disposed).toEqual([
      `${ROOT}material-maps/alg-brick.normal.high.ktx2`
    ]);

    quality = 'high';
    scene.refresh();
    await flush();
    // The classic map stays bound until the high one decoded.
    expect(brick.applied.length).toBe(1);
    loader.finishAll();
    await scene.idle();
    expect(brick.applied.at(-1)?.[0]?.normal).toBe(
      loader.textures.get(`${ROOT}material-maps/alg-brick.normal.high.ktx2`)
    );
    expect(loader.disposed).toContain(
      `${ROOT}material-maps/alg-brick.normal.classic.ktx2`
    );
    expect(maps.held()).toBe(1);
  });

  test("a scene's teardown frees its maps and drops its loads in flight", async () => {
    const { loader, maps } = setup({ normal: true });
    const scene = maps.scene(() => 'classic');
    const brick = target(BRICK);
    scene.bind(brick.value);
    await flush();
    scene.dispose();
    loader.finishAll();
    await flush();
    expect(brick.applied).toEqual([]);
    expect(maps.held()).toBe(0);
    expect(loader.disposed).toEqual([
      `${ROOT}material-maps/alg-brick.normal.classic.ktx2`
    ]);
  });
});
