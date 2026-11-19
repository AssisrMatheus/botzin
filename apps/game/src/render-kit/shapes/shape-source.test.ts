// The shared half of a shape template: what the GPU content cache holds per shape (T-390).
// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

import { describe, expect, test } from 'bun:test';
import {
  BoxGeometry,
  DataTexture,
  Group,
  Mesh,
  MeshBasicMaterial
} from 'three/webgpu';

import type { RigData } from '../animation/thread-pose.ts';

import { createGpuContentCache } from '../../engine/assets/gpu-cache.ts';
import {
  acquireShapeSource,
  rigBytes,
  shapeBytes,
  type ShapeSource
} from './shape-source.ts';

const KTX = {} as KTX2Loader;

const RIG: RigData = {
  nodeCount: 1,
  restRotation: new Float32Array(4),
  restTranslation: new Float32Array(3),
  sequences: [
    {
      blend: false,
      cyclic: true,
      duration: 1,
      name: 'root',
      priority: 0,
      rotations: {
        nodes: new Int32Array(1),
        times: [new Float32Array(2)],
        values: [new Float32Array(8)]
      },
      translations: {
        nodes: new Int32Array(0),
        times: [],
        values: []
      }
    }
  ]
};

/** A source over one textured box, with what its disposal frees recorded. */
const makeSource = (freed: string[]) => {
  const geometry = new BoxGeometry();
  const map = new DataTexture(new Uint8Array(4 * 4 * 4), 4, 4);
  const material = new MeshBasicMaterial({ map });
  const scene = new Group();

  scene.add(new Mesh(geometry, material), new Mesh(geometry, material));
  geometry.addEventListener('dispose', () => freed.push('geometry'));
  map.addEventListener('dispose', () => freed.push('texture'));
  material.addEventListener('dispose', () => freed.push('material'));

  const source: ShapeSource = {
    /** No sequences. */
    clip: () => undefined,
    /** Two meshes. */
    meshCount: () => 2,
    rig: RIG,
    scene,
    /** No sequences. */
    sequenceIndex: () => -1
  };

  return { geometry, source };
};

describe('shapeBytes', () => {
  test('counts every geometry and texture once, and the rig', () => {
    const { geometry, source } = makeSource([]);
    let geometryBytes = geometry.index?.array.byteLength ?? 0;

    for (const attribute of Object.values(geometry.attributes)) {
      geometryBytes += attribute.array.byteLength;
    }

    expect(rigBytes(RIG)).toBe(16 + 12 + 4 + 8 + 32);
    expect(shapeBytes(source.scene, RIG)).toBe(
      geometryBytes + 4 * 4 * 4 + rigBytes(RIG)
    );
  });
});

describe('acquireShapeSource', () => {
  test('the content-keyed lease cites its governing spec', async () => {
    const text = await Bun.file(
      new URL('./shape-source.ts', import.meta.url)
    ).text();
    expect(text).toContain(
      '// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches\nexport const acquireShapeSource'
    );
    expect(text).toContain('T-401 uses the bundle file');
  });

  // spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
  test('equal hashes share one build across URLs, and a changed hash builds another source', async () => {
    const cache = createGpuContentCache({ budgetBytes: 1_000_000 });
    let hash = 'a'.repeat(64);
    let loads = 0;
    let lookups = 0;
    /** Returns the current manifest hash. */
    const hashOf = () => {
      lookups += 1;
      return Promise.resolve(hash);
    };
    /** Counts the source uploads. */
    const load = () => {
      loads += 1;
      return Promise.resolve(makeSource([]).source);
    };
    const first = await acquireShapeSource(cache, '/a.glb', KTX, load, hashOf);
    const second = await acquireShapeSource(cache, '/b.glb', KTX, load, hashOf);
    expect(first.source).toBe(second.source);
    expect(cache.builds()).toBe(1);
    expect(loads).toBe(1);
    expect(cache.leases(cache.idOf(hash))).toBe(2);
    hash = 'b'.repeat(64);
    const third = await acquireShapeSource(cache, '/a.glb', KTX, load, hashOf);
    expect(third.source).not.toBe(first.source);
    expect(cache.builds()).toBe(2);
    expect(cache.entries()).toBe(2);
    expect(lookups).toBe(3);
    first.release();
    first.release();
    expect(cache.leases(cache.idOf('a'.repeat(64)))).toBe(1);
    second.release();
    third.release();
    expect(cache.leases(cache.idOf(hash))).toBe(0);
    cache.dispose();
  });

  test('two leases of one url load it once; the last release keeps the shape cached', async () => {
    const cache = createGpuContentCache({ budgetBytes: 1_000_000 });
    const freed: string[] = [];
    let loads = 0;
    /** Counts the loads of a stand-in shape. */
    const load = () => {
      loads += 1;

      return Promise.resolve(makeSource(freed).source);
    };
    const first = await acquireShapeSource(cache, '/a.glb', KTX, load);
    const second = await acquireShapeSource(cache, '/a.glb', KTX, load);

    expect(second.source).toBe(first.source);
    expect(loads).toBe(1);
    expect(cache.leases(cache.idOf('/a.glb'))).toBe(2);

    first.release();
    first.release();
    expect(cache.leases(cache.idOf('/a.glb'))).toBe(1);
    second.release();

    expect(cache.leases(cache.idOf('/a.glb'))).toBe(0);
    expect(cache.entries()).toBe(1);
    expect(freed).toEqual([]);
  });

  test('a flush frees the geometry, the textures and the materials of an unleased shape', async () => {
    const cache = createGpuContentCache({ budgetBytes: 1_000_000 });
    const freed: string[] = [];
    const lease = await acquireShapeSource(cache, '/a.glb', KTX, () =>
      Promise.resolve(makeSource(freed).source)
    );

    cache.flush();
    expect(freed).toEqual([]);

    lease.release();
    cache.flush();

    expect(freed).toContain('geometry');
    expect(freed).toContain('texture');
    expect(freed).toContain('material');
    expect(cache.bytes()).toBe(0);
  });

  test('the cache holds the bytes the builder reports', async () => {
    const cache = createGpuContentCache({ budgetBytes: 1_000_000 });
    const { source } = makeSource([]);

    await acquireShapeSource(cache, '/a.glb', KTX, () =>
      Promise.resolve(source)
    );

    expect(cache.bytes()).toBe(shapeBytes(source.scene, RIG));
  });
});
