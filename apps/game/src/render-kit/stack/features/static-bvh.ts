// The static BVH (ADR 0027, T-458; global-illumination.md "0. The static BVH"): the one bounding-volume hierarchy of
// the match's static world (terrain at full resolution, interiors, static shapes; nothing that moves) that every Modern
// bake traces. It and its build thread are the only modules that import `three-mesh-bvh` (besides the bake kernels'
// WGSL tag): the tree is built off the main thread (`static-bvh.worker.ts`, the steps of the library's
// `GenerateMeshBVHWorker`) with `indirect: true` on a bake-only copy (`bake-geometry.ts`), packed once into
// storage buffers by `BVHComputeData.update()` and never refitted or rebuilt (`updateTransforms` is never called). The
// CPU tree is kept for the CPU parity check (`raycastAny`) in development and debug builds. Owned and disposed with
// the match (the ambient controller holds it).
// spec: docs/modern-rendering/global-illumination.md#0-the-static-bvh
import { MeshBVH } from 'three-mesh-bvh';
import { BVHComputeData } from 'three-mesh-bvh/webgpu';
import {
  type BufferGeometry,
  DoubleSide,
  Mesh,
  Ray,
  Sphere
} from 'three/webgpu';

import type { BakeContents } from './bake-geometry.ts';

/** The one WGSL query the bakes use, as the library builds it (`getRaycastAnyHitFn.js`): `fn( ray: Ray ) -> bool`. */
export type AnyHitFn = unknown;
/** The closest-hit query (`getRaycastFirstHitFn.js`): `fn( ray: Ray, hit: ptr<function, IntersectionResult> ) -> bool`. */
export type FirstHitFn = unknown;

/** The static BVH of a match. */
export type StaticBvh = {
  /** The CPU twin of `bvh_RaycastAnyHit` on the same tree (unbounded when `maxDist` is 0). */
  readonly anyHitCpu: (
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number
  ) => boolean;
  /**
   * The packed per-vertex attributes (`position`, and with `shaded` also `albedo` and `emissive`, each `vec4f`), a proxy
   * storage node a `wgslTagFn` template indexes by a hit's `indices` (T-464's probe rays).
   */
  readonly attributes: unknown;
  /** World-space sphere enclosing all static casters. */
  readonly bounds: Sphere;
  /** What went in, the build time and the packed sizes. */
  readonly describe: () => {
    readonly buildMs: number;
    readonly contents: BakeContents;
    readonly packMs: number;
    readonly triangles: number;
  };
  /** Frees the storage buffers and the bake geometry. */
  readonly dispose: () => void;
  /** The WGSL occlusion query, for a `wgslTagFn` template. */
  readonly raycastAnyHit: AnyHitFn;
  /** The WGSL closest-hit query (T-464). */
  readonly raycastFirstHit: FirstHitFn;
  /** Whether the packed attributes carry `albedo` and `emissive`. */
  readonly shaded: boolean;
};

/**
 * Builds the BVH over a merged world-space bake geometry: the tree in the worker, then the packing on this thread. A
 * tree deeper than the library's 60-entry traversal stack makes `update()` throw; that is returned as an error and the
 * features that need the BVH stay off (ADR 0027 Decision 6, the fallback is not built: see T-458).
 */
// spec: docs/modern-rendering/global-illumination.md#0-the-static-bvh
export const buildStaticBvh = async (
  geometry: BufferGeometry,
  contents: BakeContents
): Promise<Error | StaticBvh> => {
  const started = performance.now();
  const index = geometry.index?.array;
  const position = geometry.getAttribute('position').array;

  if (!(index instanceof Uint32Array) || !(position instanceof Float32Array)) {
    geometry.dispose();

    return new Error(
      'the bake geometry needs a 32-bit index and float positions'
    );
  }

  const worker = new Worker(
    new URL('./static-bvh.worker.ts', import.meta.url),
    {
      type: 'module'
    }
  );
  // The arrays are copied to the thread (not transferred): the packing below reads them again. The listeners remove
  // themselves (`once`): a build per level change left two on every terminated worker (T-466 leaks walk).
  const reply = await new Promise<{ error?: string; serialized?: unknown }>(
    (resolve) => {
      worker.addEventListener(
        'message',
        (event: MessageEvent<{ error?: string; serialized?: unknown }>) => {
          resolve(event.data);
        },
        { once: true }
      );
      worker.addEventListener(
        'error',
        (event) => {
          resolve({ error: event.message });
        },
        { once: true }
      );
      worker.postMessage({ index, position });
    }
  );

  worker.terminate();

  if (reply.serialized === undefined) {
    geometry.dispose();

    return new Error(`static BVH build failed: ${reply.error ?? 'no reply'}`);
  }

  const tree = MeshBVH.deserialize(
    reply.serialized as Parameters<typeof MeshBVH.deserialize>[0],
    geometry,
    { setIndex: false }
  );

  const built = performance.now();

  geometry.boundsTree = tree;

  const holder = new Mesh(geometry);
  const shaded =
    geometry.hasAttribute('albedo') && geometry.hasAttribute('emissive');
  const data = new BVHComputeData(holder, {
    attributes: shaded
      ? { albedo: 'vec4f', emissive: 'vec4f', position: 'vec4f' }
      : { position: 'vec4f' },
    autogenerateBvh: false
  });

  try {
    data.update();
  } catch (error) {
    geometry.dispose();

    return error instanceof Error ? error : new Error(String(error));
  }

  const bounds = (geometry.boundingSphere ??= new Sphere());
  geometry.computeBoundingSphere();
  const packed = performance.now();
  const ray = new Ray();
  let disposed = false;

  return {
    /** Traces one ray through the CPU tree. */
    anyHitCpu: (ox, oy, oz, dx, dy, dz, maxDist) => {
      ray.origin.set(ox, oy, oz);
      ray.direction.set(dx, dy, dz);

      return (
        tree.raycastFirst(
          ray,
          DoubleSide,
          0,
          maxDist > 0 ? maxDist : Infinity
        ) !== null
      );
    },
    attributes: (data.storage as unknown as { attributes: unknown }).attributes,
    bounds,
    /** What went in and how long it took. */
    describe: () => ({
      buildMs: built - started,
      contents,
      packMs: packed - built,
      triangles: contents.triangles
    }),
    /** Frees the buffers and the kernels. */
    dispose: () => {
      if (disposed) return;
      disposed = true;
      // `BVHComputeData.dispose` disposes each storage buffer attribute (r187 `BufferAttribute.dispose` frees it).
      (data as unknown as { dispose: () => void }).dispose();
      geometry.boundsTree = undefined;
      geometry.dispose();
    },
    raycastAnyHit: data.fns.raycastAnyHit,
    raycastFirstHit: data.fns.raycastFirstHit,
    shaded
  };
};
