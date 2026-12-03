import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import type { Material, Object3D } from 'three/webgpu';

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  AnimationClip,
  BoxGeometry,
  DataTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshBasicNodeMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  VectorKeyframeTrack
} from 'three/webgpu';

import type { SceneLighting } from '../stack/scene-lighting.ts';
import type { ShapeSource } from './shape-source.ts';

import { createGpuContentCache } from '../../engine/assets/gpu-cache.ts';
import {
  createWorldTextures,
  NO_TEXTURE_VARIANTS
} from '../../engine/textures/world-textures.ts';
import { detailFadeParams } from './detail-fade.ts';
import {
  drawAlways,
  loadBotModel,
  loadDroneModel,
  loadItemModel,
  loadWeaponModel
} from './shape-template.ts';

// These tests pin which level is chosen; the timed fade between levels is pinned in `detail-fade.test.ts`, so here the
// fade is off and a change shows at once.
const fadeEnabled = detailFadeParams.enabled;

beforeAll(() => {
  detailFadeParams.enabled = false;
});

afterAll(() => {
  detailFadeParams.enabled = fadeEnabled;
});

describe('drawAlways', () => {
  test('turns frustum culling off for every mesh under the root', () => {
    const root = new Group();
    const inner = new Group();
    const a = new Mesh(new BoxGeometry());
    const b = new Mesh(new BoxGeometry());

    inner.add(b);
    root.add(a, inner);
    expect(a.frustumCulled).toBe(true);

    drawAlways(root);

    expect(a.frustumCulled).toBe(false);
    expect(b.frustumCulled).toBe(false);
  });
});

// spec: docs/specs/game/engine/render-kit.md#materials
describe('a shape template over the GPU content cache (T-390)', () => {
  /** The renderer's texture loader over a stub KTX2 loader: no index, every URL loads as named. */
  const KTX = createWorldTextures({
    /** No index. */
    fetchVariants: () => Promise.resolve(NO_TEXTURE_VARIANTS),
    ktx: {} as KTX2Loader
  });

  /** A lighting stand-in: the materials only keep it. */
  const lightingOf = (name: string) =>
    ({
      /** The fixture's `model`. */
      model: () => 'baked',
      name,
      /** The fixture's generated-map registration (no binder: nothing binds). */
      trackMaterialMaps: () => undefined,
      /** The fixture's material registration hook. */
      trackModelMaterial: () => undefined,
      /** The fixture's generated-map release. */
      untrackMaterialMaps: () => undefined
    }) as unknown as SceneLighting;

  /** A source of one textured, standard-material box, with its geometry's disposal recorded. */
  const sourceOf = (freed: string[]): ShapeSource => {
    const geometry = new BoxGeometry();
    const material = new MeshStandardMaterial({
      map: new DataTexture(new Uint8Array(16), 2, 2)
    });
    const scene = new Group();

    geometry.addEventListener('dispose', () => freed.push('geometry'));
    scene.add(new Mesh(geometry, material));

    return {
      /** No sequences. */
      clip: () => undefined,
      /** One mesh. */
      meshCount: () => 1,
      rig: {
        nodeCount: 0,
        restRotation: new Float32Array(0),
        restTranslation: new Float32Array(0),
        sequences: []
      },
      scene,
      /** No sequences. */
      sequenceIndex: () => -1
    };
  };

  /** The material of the first mesh under `root`. */
  const materialOf = (root: Object3D) => {
    let found: Material | undefined;

    root.traverse((node) => {
      if (found === undefined && node instanceof Mesh) {
        found = (node as Mesh).material as Material;
      }
    });

    if (found === undefined) throw new Error('no mesh');

    return found;
  };

  test('two scenes build the shape once, each with its own lighting, and never edit the cached materials', async () => {
    const cache = createGpuContentCache({ budgetBytes: 1_000_000 });
    const freed: string[] = [];
    const source = sourceOf(freed);
    let loads = 0;
    /** Counts the loads. */
    const load = () => {
      loads += 1;

      return Promise.resolve(source);
    };
    const first = await loadBotModel(
      '/b.glb',
      KTX,
      lightingOf('one'),
      cache,
      load
    );

    first.dispose();

    const second = await loadBotModel(
      '/b.glb',
      KTX,
      lightingOf('two'),
      cache,
      load
    );
    const bots = [first.create(), second.create()];
    const lightings = bots.map(
      (bot) =>
        (materialOf(bot.model) as unknown as { lighting: SceneLighting })
          .lighting
    );

    // T-390: every scene's converted shape uses dynamic lighting.
    for (const bot of bots) {
      const material = materialOf(bot.model);

      expect(material.constructor.name).toBe('ShapeMaterial');
      expect(material).toHaveProperty('kind', 'dynamic');
    }
    expect(loads).toBe(1);
    expect(cache.builds()).toBe(1);
    expect(
      lightings.map(
        (lighting) => (lighting as unknown as { name: string }).name
      )
    ).toEqual(['one', 'two']);
    expect(materialOf(source.scene)).toBeInstanceOf(MeshStandardMaterial);
    expect(materialOf(bots[0]?.model ?? source.scene)).not.toBe(
      materialOf(bots[1]?.model ?? source.scene)
    );
  });

  // spec: docs/specs/game/engine/render-kit.md#shape-templates-and-views
  test('each template chooses detail levels for its own URL without changing the source', async () => {
    const cache = createGpuContentCache({ budgetBytes: 1_000_000 });
    const source = sourceOf([]);
    const high = new Mesh(new BoxGeometry());
    const low = new Mesh(new BoxGeometry());
    high.userData = { dtsDetailSize: 128, dtsObject: 7, role: 'visual' };
    low.userData = { dtsDetailSize: 2, dtsObject: 7, role: 'visual' };
    source.scene.add(high, low);
    /** Returns the same source for both URLs. */
    const load = () => Promise.resolve(source);
    const known = await loadBotModel(
      '/__dev/bot01.ktx2.glb',
      KTX,
      lightingOf('one'),
      cache,
      load
    );
    const unknown = await loadBotModel(
      '/other.glb',
      KTX,
      lightingOf('two'),
      cache,
      load
    );
    expect(known.meshCount()).toBe(3);
    expect(unknown.meshCount()).toBe(2);
    // r187 StandardDrawingPipeline.project visits visible children in order and updates LODs as it goes.
    const bot = known.create();
    const camera = new PerspectiveCamera(60, 1);
    /** Collects the visible detail sizes for one camera traversal. */
    const collected = (distance: number) => {
      const levels: number[] = [];
      camera.position.z = distance;
      camera.updateMatrixWorld();
      bot.holder.traverseVisible((node) => {
        if (node === bot.detail?.lod) bot.detail.lod.update(camera);
        const size: unknown = node.userData.dtsDetailSize;
        if (typeof size === 'number') levels.push(size);
      });
      return levels;
    };
    expect(collected(500)).toEqual([2]);
    expect(collected(2)).toEqual([128]);
    expect(unknown.create().detail).toBeUndefined();
    // A headerless template keeps each object's largest detail and drops the smaller ones.
    /** The detail sizes of a model's direct children. */
    const sizes = (root: Object3D) =>
      root.children.map(
        (node) => (node.userData as { dtsDetailSize?: number }).dtsDetailSize
      );
    expect(sizes(unknown.create().model)).toEqual([undefined, 128]);
    expect(sizes(known.create().model)).toEqual([undefined, 128, 2]);
    expect(source.scene.children).toHaveLength(3);
    // The rig is the cached source's, not extracted again per template.
    expect(known.create().rig).toBe(source.rig);
    expect(unknown.create().rig).toBe(source.rig);
    known.dispose();
    unknown.dispose();
    cache.dispose();
  });

  // T-390: a bot template releases its own cache lease on disposal.
  test('disposing a bot template releases its lease', async () => {
    const cache = createGpuContentCache({ budgetBytes: 1_000_000 });
    const url = '/bot.glb';
    const template = await loadBotModel(url, KTX, lightingOf('x'), cache, () =>
      Promise.resolve(sourceOf([]))
    );
    const id = cache.idOf(url);

    expect(cache.leases(id)).toBe(1);
    template.dispose();
    expect(cache.leases(id)).toBe(0);
  });

  // T-390: failure to clone a source returns the acquired lease.
  test('a clone failure releases the source lease', async () => {
    const cache = createGpuContentCache({ budgetBytes: 1_000_000 });
    const source = sourceOf([]);
    const url = '/broken.glb';
    const failure = new Error('clone failed');

    /** Simulates a clone failure after leasing the source. */
    source.scene.clone = () => {
      throw failure;
    };
    const pending = loadBotModel(url, KTX, lightingOf('x'), cache, () =>
      Promise.resolve(source)
    );

    const rejected = await pending.catch((error: unknown) => error);

    expect(rejected).toBe(failure);
    expect(cache.leases(cache.idOf(url))).toBe(0);
  });

  test('dispose frees the scene materials and gives the lease back once, and the cache keeps the geometry', async () => {
    const cache = createGpuContentCache({ budgetBytes: 1_000_000 });
    const freed: string[] = [];
    const other = await loadItemModel(
      '/i.glb',
      KTX,
      lightingOf('x'),
      cache,
      () => Promise.resolve(sourceOf([]))
    );
    const template = await loadWeaponModel(
      '/w.glb',
      KTX,
      lightingOf('x'),
      cache,
      () => Promise.resolve(sourceOf(freed))
    );
    const id = cache.idOf('/w.glb');
    const sceneMaterial = materialOf(template.create().model);
    let disposed = 0;

    sceneMaterial.addEventListener('dispose', () => {
      disposed += 1;
    });
    expect(cache.leases(id)).toBe(1);

    template.dispose();
    template.dispose();

    expect(disposed).toBe(1);
    expect(cache.leases(id)).toBe(0);
    expect(cache.entries()).toBe(2);
    expect(freed).toEqual([]);

    cache.flush();
    expect(freed).toEqual(['geometry']);
    expect(cache.leases(cache.idOf('/i.glb'))).toBe(1);
    other.dispose();
  });

  test('a second template of one shape takes its own lease; the entry stays while one is held', async () => {
    const cache = createGpuContentCache({ budgetBytes: 1_000_000 });
    const source = sourceOf([]);
    /** Resolves the shared source. */
    const load = () => Promise.resolve(source);
    const a = await loadItemModel('/i.glb', KTX, lightingOf('a'), cache, load);
    const b = await loadItemModel('/i.glb', KTX, lightingOf('b'), cache, load);
    const id = cache.idOf('/i.glb');

    expect(cache.leases(id)).toBe(2);
    a.dispose();
    cache.flush();
    expect(cache.entries()).toBe(1);
    b.dispose();
    cache.flush();
    expect(cache.entries()).toBe(0);
  });

  test('deployed shapes switch shared unlit IFL frames on each instance’s own ambient clock', async () => {
    const cache = createGpuContentCache({ budgetBytes: 1_000_000 });
    const frames = Array.from(
      { length: 3 },
      () =>
        new MeshBasicMaterial({
          map: new DataTexture(new Uint8Array(16), 2, 2)
        })
    );
    const [first, second, third] = frames;
    if (!first || !second || !third) throw new Error('missing test frames');
    const scene = new Group();
    scene.add(new Mesh(new BoxGeometry(), first));
    const clip = Object.assign(new AnimationClip('ambient', 3 / 30, []), {
      userData: { dts: { iflNodes: [0], toolBegin: 0 } }
    });
    const disposals: number[] = [];
    frames.forEach((frame, index) => {
      frame.map?.addEventListener('dispose', () => disposals.push(index));
    });
    const template = await loadItemModel(
      '/deployed.glb',
      KTX,
      lightingOf('match'),
      cache,
      () =>
        Promise.resolve({
          ...sourceOf([]),
          /** Returns the ambient animation started by StaticShapeData::onAdd. */
          clip: (name) => (name === clip.name ? clip : undefined),
          ifl: new Map([
            [first, { frames, index: 0, offTimes: [1 / 30, 2 / 30, 3 / 30] }]
          ]),
          scene
        })
    );
    const a = template.create();
    const b = template.create();
    const defaultMaterial = materialOf(a.holder);
    expect(defaultMaterial).toBe(materialOf(b.holder));
    expect(defaultMaterial).toBeInstanceOf(MeshBasicNodeMaterial);
    expect(defaultMaterial.transparent).toBe(false);
    expect(defaultMaterial.depthWrite).toBe(true);
    expect(defaultMaterial).toHaveProperty('map', first.map);

    a.sampler?.apply(new Float64Array([1 / 30]));
    expect(materialOf(a.holder)).toBe(defaultMaterial);
    a.sampler?.apply(new Float64Array([1.5 / 30]));
    const secondMaterial = materialOf(a.holder);
    expect(secondMaterial).toHaveProperty('map', second.map);
    expect(materialOf(b.holder)).toBe(defaultMaterial);
    expect(materialOf(scene)).toBe(first);
    b.sampler?.apply(new Float64Array([1.5 / 30]));
    expect(materialOf(b.holder)).toBe(secondMaterial);
    a.sampler?.apply(new Float64Array([2.5 / 30]));
    expect(materialOf(a.holder)).toHaveProperty('map', third.map);
    a.sampler?.apply(new Float64Array([3.5 / 30]));
    expect(materialOf(a.holder)).toBe(defaultMaterial);

    template.dispose();
    expect(disposals).toEqual([]);
    cache.flush();
    expect(disposals.toSorted()).toEqual([0, 1, 2]);
  });

  // spec: docs/specs/game/engine/render-kit.md#materials
  // Stock `TSShapeInstance::MeshObjectInstance::render` (`tsShapeInstance.cc:1842-1905`) fades any object whose
  // default visibility is in `(0.01, 0.99]` (e.g. `wall.dts` `SORT:wall` with `vis = 0.2f`), forcing `Translucent`
  // (`tsMesh.cc:778-779,823-824,1038-1048`) on every IFL frame without writing depth.
  test('faded IFL shapes keep translucency, opacity and depthWrite=false across all frames', async () => {
    const cache = createGpuContentCache({ budgetBytes: 1_000_000 });
    const frames = Array.from(
      { length: 2 },
      () =>
        new MeshBasicMaterial({
          depthWrite: false,
          map: new DataTexture(new Uint8Array(16), 2, 2),
          opacity: 0.2,
          transparent: true
        })
    );
    const [first, second] = frames;
    if (!first || !second) throw new Error('missing test frames');
    const mesh = new Mesh(new BoxGeometry(), first);
    mesh.userData = { dtsVisibility: 0.2 };
    const scene = new Group();
    scene.add(mesh);
    const clip = Object.assign(new AnimationClip('ambient', 2 / 30, []), {
      userData: { dts: { iflNodes: [0], toolBegin: 0 } }
    });
    const template = await loadItemModel(
      '/faded-wall.glb',
      KTX,
      lightingOf('match'),
      cache,
      () =>
        Promise.resolve({
          ...sourceOf([]),
          /** Returns the ambient IFL clip. */
          clip: (name) => (name === clip.name ? clip : undefined),
          ifl: new Map([
            [first, { frames, index: 0, offTimes: [1 / 30, 2 / 30] }]
          ]),
          scene
        })
    );

    const wall = template.create();
    const frame0 = materialOf(wall.holder);
    expect(frame0).toBeInstanceOf(MeshBasicNodeMaterial);
    expect(frame0.transparent).toBe(true);
    expect(frame0.depthWrite).toBe(false);
    expect(frame0.opacity).toBeCloseTo(0.2, 5);

    wall.sampler?.apply(new Float64Array([1.5 / 30]));
    const frame1 = materialOf(wall.holder);
    expect(frame1).not.toBe(frame0);
    expect(frame1.transparent).toBe(true);
    expect(frame1.depthWrite).toBe(false);
    expect(frame1.opacity).toBeCloseTo(0.2, 5);

    template.dispose();
    cache.flush();
  });

  // spec: docs/specs/game/engine/render-kit.md#materials
  test('faded IFL deployed shapes advance map frame by frame and wrap while keeping 20% translucency', async () => {
    const cache = createGpuContentCache({ budgetBytes: 1_000_000 });
    const count = 11;
    const frames = Array.from({ length: count }, (_, index) => {
      const map = new DataTexture(new Uint8Array(16), 2, 2);
      map.name = `frame_${String(index + 1).padStart(2, '0')}.jpg`;
      return new MeshBasicMaterial({ map });
    });
    const first = frames[0];
    if (!first) throw new Error('missing test frames');
    const mesh = new Mesh(new BoxGeometry(), first);
    mesh.userData = { dtsVisibility: 0.2 };
    const scene = new Group();
    scene.add(mesh);
    const offTimes = frames.map((_, index) => (index + 1) / 30);
    const clip = Object.assign(new AnimationClip('ambient', count / 30, []), {
      userData: { dts: { iflNodes: [0], toolBegin: 0 } }
    });
    const template = await loadItemModel(
      '/faded-ifl-cycle.glb',
      KTX,
      lightingOf('match'),
      cache,
      () =>
        Promise.resolve({
          ...sourceOf([]),
          /** Returns the ambient IFL clip. */
          clip: (name) => (name === clip.name ? clip : undefined),
          ifl: new Map([[first, { frames, index: 0, offTimes }]]),
          scene
        })
    );

    const instance = template.create();
    expect(instance.sampler).toBeDefined();
    const cell = new Float64Array(1);
    const seenMaps: string[] = [];

    for (let step = 0; step <= count; step += 1) {
      cell[0] = (step + 0.5) / 30;
      instance.sampler?.apply(cell);
      const current = materialOf(instance.holder);
      const expectedFrame = frames[step % count];
      expect(current).toBeInstanceOf(MeshBasicNodeMaterial);
      expect(current).toHaveProperty('map', expectedFrame?.map);
      expect(current.transparent).toBe(true);
      expect(current.depthWrite).toBe(false);
      expect(current.opacity).toBeCloseTo(0.2, 5);
      seenMaps.push((current as MeshBasicNodeMaterial).map?.name ?? '');
    }

    expect(seenMaps).toEqual([
      ...frames.map((frame) => frame.map?.name ?? ''),
      first.map?.name ?? ''
    ]);

    template.dispose();
    cache.flush();
  });
  // bin:0x4a89bf..0x4a8a24: a drone's thread plays `ambient`, else `active` (the second generation's shapes have only `active`).
  test('a drone loops `ambient`, else `active`, and nothing without either', async () => {
    const cache = createGpuContentCache({ budgetBytes: 1_000_000 });
    /** A drone source whose only sequence is `name`, moving its one mesh. */
    const droneOf = (name: string) => () => {
      const source = sourceOf([]);
      const mesh = source.scene.children[0];
      if (mesh === undefined) throw new Error('no mesh');
      mesh.name = 'drone';
      const clip = new AnimationClip(name, 1, [
        new VectorKeyframeTrack('drone.position', [0, 1], [0, 0, 0, 1, 1, 1])
      ]);

      return Promise.resolve({
        ...source,
        /** The drone's one sequence. */
        clip: (wanted: string) => (wanted === name ? clip : undefined)
      });
    };
    /** Whether a drone made from a source with only `name` loops a thread. */
    const loops = async (name: string) => {
      const template = await loadDroneModel(
        `/${name}.glb`,
        KTX,
        lightingOf('match'),
        cache,
        droneOf(name)
      );
      const drone = template.create();
      const looping = drone.sampler !== undefined || drone.mixer !== undefined;
      template.dispose();

      return looping;
    };

    expect(await loops('ambient')).toBe(true);
    expect(await loops('active')).toBe(true);
    expect(await loops('fire')).toBe(false);
  });
});
