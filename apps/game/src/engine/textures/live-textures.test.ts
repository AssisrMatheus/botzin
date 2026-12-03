// Live texture quality swaps: a scene view's `setQuality` replaces each texture in place (`world-textures.ts`,
// `live-textures.ts`; owner steering 2026-12-03, `work/texture-contract.md`).
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

import { describe, expect, test } from 'bun:test';
import {
  BoxGeometry,
  CompressedTexture,
  DataTexture,
  Group,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  NoColorSpace,
  SRGBColorSpace
} from 'three/webgpu';

import type { SceneEvent } from '../scenes/scene-definition.ts';

import { createEventBus } from '../event-bus.ts';
import {
  followTexture,
  gltfTextureSlots,
  isTextureSwapping,
  replaceTexturePixels
} from './live-textures.ts';
import { createWorldTextures, parseTextureVariants } from './world-textures.ts';

const ROOT = '/__dev/';

/** The fixture index: five skies with a Classic sibling and every tier, one shape with `high` and `ultra`. */
const INDEX = parseTextureVariants({
  classic: [1, 2, 3, 4, 5].map((n) => `/environment/sky_0${String(n)}.webp`),
  ktx2: ['/particles/smoke.webp'],
  variants: {
    '/environment/sky_01.webp': ['low', 'medium', 'high', 'ultra'],
    '/environment/sky_02.webp': ['low', 'medium', 'high', 'ultra'],
    '/environment/sky_03.webp': ['low', 'medium', 'high', 'ultra'],
    '/environment/sky_04.webp': ['low', 'medium', 'high', 'ultra'],
    '/environment/sky_05.webp': ['low', 'medium', 'high', 'ultra'],
    '/player/bot01/player.ktx2.glb': ['high', 'ultra']
  },
  version: 1
});

/** A load the test resolves or rejects when it wants. */
type Pending = {
  readonly reject: (error: Error) => void;
  readonly resolve: () => void;
  readonly url: string;
};

/**
 * A KTX2 and glTF source whose loads wait for the test: each load is recorded, and `settle` resolves them. Textures are
 * sRGB compressed textures named by their URL; glTFs are one mesh with a base colour map at texture 0.
 */
const harness = ({ auto = true } = {}) => {
  const pending: Pending[] = [];
  const started: string[] = [];
  const freed: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;

  /** Records the start and waits for the test (or resolves at once). */
  const begin = async (url: string) => {
    started.push(url);
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      if (!auto)
        await new Promise<void>((resolve, reject) => {
          pending.push({ reject, resolve, url });
        });
    } finally {
      inFlight -= 1;
    }
  };

  /** A compressed sRGB texture standing for the file at `url`. */
  const texture = (url: string) => {
    const made = new CompressedTexture(
      [{ data: new Uint8Array(16), height: 4, width: 4 }],
      4,
      4
    );
    made.colorSpace = SRGBColorSpace;
    made.name = url;
    made.addEventListener('dispose', () => {
      // A swap's release of a live texture is not its owner freeing it.
      if (!isTextureSwapping(made)) freed.push(`texture ${url}`);
    });
    return made;
  };

  /** A one-mesh glTF whose material samples texture 0 (and an IFL-like extra material samples texture 1). */
  const gltf = (url: string): GLTF => {
    const base = texture(`${url}#0`);
    const frame = texture(`${url}#1`);
    const material = new MeshBasicMaterial({ map: base });
    const frameMaterial = new MeshBasicMaterial({ map: frame });
    const geometry = new BoxGeometry();
    geometry.addEventListener('dispose', () => {
      freed.push(`geometry ${url}`);
    });
    material.addEventListener('dispose', () => {
      freed.push(`material ${url}`);
    });
    const scene = new Group();
    scene.add(new Mesh(geometry, material));
    const byIndex = [base, frame];
    return {
      animations: [],
      asset: {},
      cameras: [],
      parser: {
        associations: new Map<object, object>([
          [base, { textures: 0 }],
          [frame, { textures: 1 }],
          [frameMaterial, { materials: 1 }],
          [material, { materials: 0 }]
        ]),
        /** The loader's texture dependency by index. */
        getDependency: (type: string, index: number) =>
          type === 'texture'
            ? Promise.resolve(byIndex[index])
            : Promise.reject(new Error(type)),
        json: {
          textures: [
            { extensions: { KHR_texture_basisu: { source: 0 } } },
            { extensions: { KHR_texture_basisu: { source: 1 } } }
          ]
        }
      },
      scene,
      scenes: [scene],
      userData: {}
    } as unknown as GLTF;
  };

  const textures = createWorldTextures({
    /** Supplies the fixture tier index. */
    fetchVariants: () => Promise.resolve(INDEX),
    ktx: {
      /** Disposes the fixture decoder. */
      dispose: () => undefined
    } as unknown as KTX2Loader,
    /** Waits, then returns the texture. */
    loadGltfFile: async (url) => {
      await begin(url);
      return gltf(url);
    },
    /** Waits, then returns the texture. */
    loadKtx2: async (url) => {
      await begin(url);
      return texture(url);
    }
  });
  const events: SceneEvent[] = [];
  const bus = createEventBus<SceneEvent>();
  for (const type of ['asset:request', 'asset:ready', 'asset:failed'] as const)
    bus.on(type, (event) => {
      events.push(event);
    });

  return {
    bus,
    events,
    freed,
    /** The most loads running at once so far. */
    maxInFlight: () => maxInFlight,
    pending,
    /** Settles the oldest pending load. */
    settle: async (error?: Error) => {
      const next = pending.shift();
      if (error === undefined) next?.resolve();
      else next?.reject(error);
      for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
    },
    started,
    textures
  };
};

/** Lets queued promise callbacks run. */
const flush = async () => {
  for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
};

describe('live texture quality swaps', () => {
  test('a scene view swaps a texture in place: same object, new pixels, reported in the prefetch lane', async () => {
    const { bus, events, freed, textures } = harness();
    const scene = textures.scene(bus);
    const sky = await scene.loadTexture(`${ROOT}environment/sky_01.webp`, {
      colorSpace: SRGBColorSpace
    });
    const before = sky.source;
    sky.wrapS = 1000;
    scene.setQuality?.('high');
    await scene.idle?.();
    expect(sky.source).not.toBe(before);
    expect(sky.colorSpace).toBe(SRGBColorSpace);
    expect(sky.wrapS).toBe(1000);
    expect(sky.flipY).toBe(false);
    expect(events).toEqual([
      {
        lane: 'prefetch',
        name: `${ROOT}environment/sky_01.webp`,
        type: 'asset:request'
      },
      { name: `${ROOT}environment/sky_01.webp`, type: 'asset:ready' }
    ]);
    // The replacement object was freed; the live one was not freed for good.
    expect(freed).toContain(`texture ${ROOT}environment/sky_01.high.ktx2`);
    expect(freed).not.toContain(
      `texture ${ROOT}environment/sky_01.classic.ktx2`
    );
    expect(scene.quality()).toBe('high');
  });

  test('the same level again does nothing', async () => {
    const h = harness({ auto: false });
    const scene = h.textures.scene();
    const loading = scene.loadTexture(`${ROOT}environment/sky_01.webp`);
    await flush();
    await h.settle();
    await loading;
    expect(h.started).toEqual([`${ROOT}environment/sky_01.classic.ktx2`]);
    scene.setQuality?.('classic');
    await flush();
    expect(h.started).toHaveLength(1);
    expect(h.pending).toHaveLength(0);
  });

  test('a later level supersedes queued and running loads; the stale result is freed and reported as an AbortError', async () => {
    const h = harness({ auto: false });
    const scene = h.textures.scene(h.bus);
    const loading = scene.loadTexture(`${ROOT}environment/sky_01.webp`);
    await flush();
    await h.settle();
    const sky = await loading;
    scene.setQuality?.('high');
    await flush();
    expect(h.started.at(-1)).toBe(`${ROOT}environment/sky_01.high.ktx2`);
    scene.setQuality?.('ultra');
    await flush();
    expect(h.started.at(-1)).toBe(`${ROOT}environment/sky_01.ultra.ktx2`);
    // The same level while it loads shares that load.
    scene.setQuality?.('ultra');
    await flush();
    expect(h.started).toHaveLength(3);
    await h.settle(); // high arrives: stale
    expect(h.freed).toContain(`texture ${ROOT}environment/sky_01.high.ktx2`);
    const failed = h.events.find((event) => event.type === 'asset:failed');
    expect(failed?.type === 'asset:failed' && failed.cause.name).toBe(
      'AbortError'
    );
    await h.settle(); // ultra arrives
    await scene.idle?.();
    expect(h.freed).toContain(`texture ${ROOT}environment/sky_01.ultra.ktx2`);
    expect(
      h.events.filter((event) => event.type === 'asset:ready')
    ).toHaveLength(1);
    expect(sky.isTexture).toBe(true);
  });

  test('a quality change decodes at most two assets at once', async () => {
    const h = harness({ auto: false });
    const scene = h.textures.scene();
    const loads = [1, 2, 3, 4, 5].map((n) =>
      scene.loadTexture(`${ROOT}environment/sky_0${String(n)}.webp`)
    );
    await flush();
    while (h.pending.length > 0) await h.settle();
    await Promise.all(loads);
    const before = h.maxInFlight();
    scene.setQuality?.('ultra');
    await flush();
    expect(h.pending).toHaveLength(2);
    while (h.pending.length > 0) await h.settle();
    await scene.idle?.();
    expect(h.started.filter((url) => url.includes('.ultra.'))).toHaveLength(5);
    expect(h.maxInFlight()).toBe(Math.max(before, 2));
  });

  test('a failed swap keeps the previous pixels and reports the cause', async () => {
    const h = harness({ auto: false });
    const scene = h.textures.scene(h.bus);
    const loading = scene.loadTexture(`${ROOT}environment/sky_01.webp`);
    await flush();
    await h.settle();
    const sky = await loading;
    const before = sky.source;
    scene.setQuality?.('high');
    await flush();
    await h.settle(new Error('404'));
    await scene.idle?.();
    expect(sky.source).toBe(before);
    const failed = h.events.find((event) => event.type === 'asset:failed');
    expect(failed?.type === 'asset:failed' && failed.cause.message).toBe('404');
  });

  test('a model keeps its geometry and materials; each texture slot, IFL frames included, takes the new file and the replacement glTF is freed', async () => {
    const h = harness();
    const scene = h.textures.scene(h.bus);
    const gltf = await scene.loadGltf(`${ROOT}player/bot01/player.ktx2.glb`);
    const mesh = gltf.scene.children[0] as Mesh;
    const { geometry } = mesh;
    const material = mesh.material as MeshBasicMaterial;
    const map = material.map;
    if (!map) throw new Error('Fixture must bind the base texture');
    const frameMaterial = [...gltf.parser.associations.keys()].find(
      (object) => object !== material && object instanceof MeshBasicMaterial
    ) as MeshBasicMaterial;
    const frame = frameMaterial.map;
    if (!frame) throw new Error('Fixture must bind the frame texture');
    const sources = [map.source, frame.source];
    scene.setQuality?.('ultra');
    await scene.idle?.();
    expect(mesh.geometry).toBe(geometry);
    expect(mesh.material).toBe(material);
    expect(material.map).toBe(map);
    expect(map.source).not.toBe(sources[0]);
    expect(frame.source).not.toBe(sources[1]);
    const tier = `${ROOT}player/bot01/player.ultra.ktx2.glb`;
    for (const resource of [
      `geometry ${tier}`,
      `material ${tier}`,
      `texture ${tier}#0`,
      `texture ${tier}#1`
    ])
      expect(h.freed).toContain(resource);
    expect(h.freed).not.toContain(
      `geometry ${ROOT}player/bot01/player.ktx2.glb`
    );
  });

  test('a stale model load is freed whole', async () => {
    const h = harness({ auto: false });
    const scene = h.textures.scene(h.bus);
    const loading = scene.loadGltf(`${ROOT}player/bot01/player.ktx2.glb`);
    await flush();
    await h.settle();
    await loading;
    scene.setQuality?.('high');
    await flush();
    scene.setQuality?.('classic');
    await flush();
    await h.settle();
    await scene.idle?.();
    const tier = `${ROOT}player/bot01/player.high.ktx2.glb`;
    for (const resource of [`geometry ${tier}`, `texture ${tier}#0`])
      expect(h.freed).toContain(resource);
  });

  test("the next scene's view adopts a cached model and brings it to its quality; the old view's teardown cannot cancel it", async () => {
    const h = harness();
    const first = h.textures.scene();
    const gltf = await first.loadGltf(`${ROOT}player/bot01/player.ktx2.glb`);
    const map = ((gltf.scene.children[0] as Mesh).material as MeshBasicMaterial)
      .map;
    if (!map) throw new Error('Fixture must bind the cached texture');
    const classic = map.source;
    const next = h.textures.scene();
    next.setQuality?.('high');
    await next.adoptModel(gltf.scene);
    expect(map.source).not.toBe(classic);
    first.dispose();
    const high = map.source;
    next.setQuality?.('ultra');
    await next.idle?.();
    expect(map.source).not.toBe(high);
    expect(h.started.at(-1)).toBe(`${ROOT}player/bot01/player.ultra.ktx2.glb`);
  });

  test('a disposed scene view swaps nothing more and reports nothing more', async () => {
    const h = harness({ auto: false });
    const scene = h.textures.scene(h.bus);
    const loading = scene.loadTexture(`${ROOT}environment/sky_01.webp`);
    await flush();
    await h.settle();
    const sky = await loading;
    const before = sky.source;
    scene.setQuality?.('high');
    await flush();
    const reported = h.events.length;
    scene.dispose();
    await h.settle();
    await scene.idle?.();
    expect(sky.source).toBe(before);
    expect(h.events).toHaveLength(reported);
    expect(h.freed).toContain(`texture ${ROOT}environment/sky_01.high.ktx2`);
    scene.setQuality?.('ultra');
    await flush();
    expect(h.pending).toHaveLength(0);
  });

  test('a texture still loading when the quality changes joins the new quality', async () => {
    const h = harness({ auto: false });
    const scene = h.textures.scene();
    const loading = scene.loadTexture(`${ROOT}environment/sky_01.webp`);
    await flush();
    scene.setQuality?.('high');
    await flush();
    await h.settle();
    await loading;
    await flush();
    expect(h.started.at(-1)).toBe(`${ROOT}environment/sky_01.high.ktx2`);
  });

  test('the renderer view has no live swaps', () => {
    const { textures } = harness();
    expect(textures.setQuality).toBeUndefined();
    expect(textures.scene().setQuality).toBeTypeOf('function');
  });
});

describe('replacing pixels in place', () => {
  test('a raw single-level image becomes a compressed tier and back, keeping its sampler and colour space', () => {
    const data = new Uint8Array(64);
    const target = new DataTexture(data, 4, 4);
    target.colorSpace = NoColorSpace;
    target.minFilter = LinearMipmapLinearFilter;
    target.wrapT = 1000;
    let released = 0;
    target.addEventListener('dispose', () => {
      if (isTextureSwapping(target)) released += 1;
    });
    const tier = new CompressedTexture(
      [{ data: new Uint8Array(16), height: 4, width: 4 }],
      4,
      4
    );
    replaceTexturePixels(target, tier);
    expect(released).toBe(1);
    /** The uploader flags the swap rewrote. */
    const kind = target as unknown as {
      isCompressedTexture?: boolean;
      isDataTexture?: boolean;
    };
    expect(kind.isCompressedTexture).toBe(true);
    expect(kind.isDataTexture).toBe(false);
    expect(target.mipmaps).toBe(tier.mipmaps);
    expect(target.generateMipmaps).toBe(false);
    expect(target.colorSpace).toBe(NoColorSpace);
    expect(target.wrapT).toBe(1000);
    const raw = new DataTexture(new Uint8Array(64), 4, 4);
    raw.mipmaps = [];
    replaceTexturePixels(target, raw);
    expect(kind.isDataTexture).toBe(true);
    expect(target.mipmaps).toEqual([]);
    expect(target.generateMipmaps).toBe(true);
    expect(target.source).toBe(raw.source);
  });

  test('a follower link ends when either texture is freed for good', () => {
    const map = new DataTexture(new Uint8Array(64), 4, 4);
    const copy = map.clone();
    followTexture(map, copy);
    copy.dispose();
    const tier = new DataTexture(new Uint8Array(64), 4, 4);
    replaceTexturePixels(map, tier);
    expect(copy.source).not.toBe(tier.source);
  });

  test('glTF slots group every texture sharing an indexed texture’s pixels', () => {
    const base = new CompressedTexture([], 4, 4);
    const clone = base.clone();
    const material = new MeshBasicMaterial({ map: clone });
    const scene = new Group();
    scene.add(new Mesh(new BoxGeometry(), material));
    const slots = gltfTextureSlots({
      parser: { associations: new Map([[base, { textures: 3 }]]) },
      scenes: [scene]
    } as unknown as GLTF);
    expect([...(slots.get(3) ?? [])]).toEqual([base, clone]);
  });

  test('an association without a value is skipped (GLTFLoader r187 copies `undefined` onto derived materials)', () => {
    // `GLTFLoader.js:3652`: `associations.set(cachedMaterial, associations.get(material))` for a vertex-colour, flat or
    // skinned variant of a material the loader made itself (no glTF index), which has no association.
    const base = new CompressedTexture([], 4, 4);
    const derived = new MeshBasicMaterial({ map: base });
    const slots = gltfTextureSlots({
      parser: {
        associations: new Map<object, unknown>([
          [base, { textures: 0 }],
          [derived, undefined]
        ])
      },
      scenes: []
    } as unknown as GLTF);
    expect([...(slots.get(0) ?? [])]).toEqual([base]);
  });
});
