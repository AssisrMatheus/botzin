// The two ambient bakes against the static BVH (T-458; global-illumination.md "2. Terrain sky visibility",
// lighting-shadows.md "2. Static sun shadow"): compute kernels over the terrain grid, one invocation per texel, whose
// rays call the library's `bvh_RaycastAnyHit` from WGSL (a `wgslTagFn`, as three-mesh-bvh's own kernels are written).
// Results live in storage buffers (one `vec4` per sky-visibility texel; one `f32` per static-sun texel, with display,
// target and previous copies blended by a small compute pass, ADR 0028 Decision 7), so no storage texture format limit
// applies; the materials read the display copy with a bilinear lookup by world position (`grid-sample.ts`). A chunk is a
// fixed run of texels through an offset uniform: no frame index enters a ray set (ADR 0028 Decision 10). The WGSL
// helpers are the formulas of `ambient-grid.ts` written once more; the frame check compares the two.
// spec: docs/modern-rendering/global-illumination.md#ambient-as-built-t-458
import * as bvhWebgpu from 'three-mesh-bvh/webgpu';
import { Fn, If, instanceIndex, mix, storage, uint, uniform } from 'three/tsl';
import {
  type Node,
  StorageBufferAttribute,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import type { AmbientGrid } from './ambient-grid.ts';
import type { StaticBvh } from './static-bvh.ts';

export { createVirtualShadow } from './virtual-shadow.ts';

/** Texels per chunk: one 64 x 64 tile's worth (lighting-rebakes.md, "Chunks"). */
export const CHUNK_TEXELS = 4096;

/**
 * The library's WGSL template tag and ray struct: exported by 0.9.18's `webgpu/index.js` (`nodes/WGSLTagFnNode.js`,
 * `tsl/structs.js`, marked "temporary exports") but absent from its `index.d.ts`, so typed here (ADR 0027 Decision 5).
 */
const { rayStruct, wgslTagFn } = bvhWebgpu as unknown as {
  readonly rayStruct: unknown;
  readonly wgslTagFn: unknown;
};
/** The `wgslTagFn` template tag, typed for this module. */
const wgsl = wgslTagFn as (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => (...params: unknown[]) => Node;

/** A texel's rotation of the ray sets (twin of `hashCell`). */
const hashCellFn = wgsl`
  fn bz_hashCell( i: f32, j: f32 ) -> f32 {
    return fract( 52.9829189 * fract( 0.06711056 * i + 0.00583715 * j ) );
  }
`;

/** The tangent of an orthonormal pair around `n` (twin of `basisInto`); the bitangent is `cross( n, t )`. */
const tangentFn = wgsl`
  fn bz_tangent( n: vec3f ) -> vec3f {
    let axis = select( vec3f( 0.0, 0.0, 1.0 ), vec3f( 1.0, 0.0, 0.0 ), abs( n.z ) > 0.999 );
    return normalize( cross( axis, n ) );
  }
`;

/** Ray `i` of `count` over the hemisphere around `n`, cosine-weighted (twin of `cosineHemisphereInto`). */
const cosineHemisphereFn = wgsl`
  fn bz_cosineHemisphere( n: vec3f, i: u32, count: u32, rotation: f32 ) -> vec3f {
    let u1 = ( f32( i ) + 0.5 ) / f32( count );
    let u2 = fract( f32( i ) * 0.61803398875 + rotation );
    let r = sqrt( u1 );
    let a = 6.28318530718 * u2;
    let t = ${tangentFn}( n );
    let b = cross( n, t );
    return normalize( t * ( r * cos( a ) ) + b * ( r * sin( a ) ) + n * sqrt( 1.0 - u1 ) );
  }
`;

/** Point `i` of `count` on the sun's disc around `l` (twin of `sunDiscInto`). */
const sunDiscFn = wgsl`
  fn bz_sunDisc( l: vec3f, i: u32, count: u32, tanRadius: f32, rotation: f32 ) -> vec3f {
    let r = sqrt( ( f32( i ) + 0.5 ) / f32( count ) ) * tanRadius;
    let a = 6.28318530718 * fract( f32( i ) * 0.61803398875 + rotation );
    let t = ${tangentFn}( l );
    let b = cross( l, t );
    return normalize( l + t * ( r * cos( a ) ) + b * ( r * sin( a ) ) );
  }
`;

/** A storage buffer of `count` elements of `type`, zeroed. */
const buffer = (count: number, type: 'float' | 'vec4') =>
  new StorageBufferAttribute(
    new Float32Array(count * (type === 'vec4' ? 4 : 1)),
    type === 'vec4' ? 4 : 1
  );

/** The grid's ground and normal buffers on the GPU (read-only in the kernels and the materials). */
export const createGridBuffers = (grid: AmbientGrid) => {
  const count = grid.side * grid.side;
  const ground = new StorageBufferAttribute(grid.ground, 4);
  const normals = new StorageBufferAttribute(grid.normals, 4);

  return {
    count,
    /** Frees the buffers and the kernels. */
    dispose: () => {
      ground.dispose();
      normals.dispose();
    },
    grid,
    ground,
    /** A read-only node of the ground points (a fresh node per reader, one attribute). */
    groundNode: () => storage(ground, 'vec4', count).toReadOnly(),
    normals,
    /** A read-only node of the normals. */
    normalsNode: () => storage(normals, 'vec4', count).toReadOnly()
  };
};

/** The grid buffers of one bake. */
export type GridBuffers = ReturnType<typeof createGridBuffers>;

/** A bake's live values, written in place between dispatches. */
export type SkyBakeUniforms = ReturnType<typeof skyBakeUniforms>;

/** The sky-visibility bake's uniforms. */
const skyBakeUniforms = () => ({
  bias: uniform(0.05),
  lift: uniform(2),
  offset: uniform(0, 'uint'),
  range: uniform(64),
  rays: uniform(32, 'uint')
});

/**
 * The sky-visibility bake: one `vec4` per texel, `( bent x, bent z ) * 0.5 + 0.5`, the open fraction at the ground and
 * at `lift` above it. Geometry-only, so one copy: baked at load and when its size or ray values change.
 */
// spec: docs/modern-rendering/global-illumination.md#2-terrain-sky-visibility
export const createSkyVisibilityBake = (bvh: StaticBvh, grid: GridBuffers) => {
  const result = buffer(grid.count, 'vec4');
  const values = skyBakeUniforms();
  const ground = grid.groundNode();
  const normals = grid.normalsNode();
  const texel = wgsl`
    fn bz_skyVisibility( cell: u32, rays: u32, range: f32, lift: f32, bias: f32, side: u32 ) -> vec4f {
      let g = ${ground}[ cell ].xyz;
      let n = ${normals}[ cell ].xyz;
      let rotation = ${hashCellFn}( f32( cell % side ), f32( cell / side ) );
      let origin = g + n * bias;
      var openGround = 0.0;
      var openLifted = 0.0;
      var bent = vec2f( 0.0 );
      for ( var i = 0u; i < rays; i = i + 1u ) {
        let d = ${cosineHemisphereFn}( n, i, rays, rotation );
        var ray: ${rayStruct};
        ray.origin = origin;
        ray.direction = d;
        ray.maxDist = range;
        if ( !${bvh.raycastAnyHit}( ray ) ) {
          openGround = openGround + 1.0;
          bent = bent + d.xz;
        }
        ray.origin = origin + vec3f( 0.0, lift, 0.0 );
        if ( !${bvh.raycastAnyHit}( ray ) ) {
          openLifted = openLifted + 1.0;
        }
      }
      let count = f32( rays );
      return vec4f( bent / count * 0.5 + 0.5, openGround / count, openLifted / count );
    }
  `;
  const out = storage(result, 'vec4', grid.count);
  const kernel = Fn(() => {
    const cell = instanceIndex.add(values.offset);

    If(cell.lessThan(uint(grid.count)), () => {
      out
        .element(cell)
        .assign(
          texel(
            cell,
            values.rays,
            values.range,
            values.lift,
            values.bias,
            uint(grid.grid.side)
          )
        );
    });
  })()
    .compute(CHUNK_TEXELS, [64])
    .setName('ambient: sky visibility');
  const chunks = Math.ceil(grid.count / CHUNK_TEXELS);

  return {
    chunks,
    /** Frees the buffers and the kernels. */
    dispose: () => {
      kernel.dispose();
      result.dispose();
    },
    /** The result as a read-only node for the materials. */
    node: () => storage(result, 'vec4', grid.count).toReadOnly(),
    result,
    /** Runs chunk `index`. */
    runChunk: (renderer: WebGPURenderer, index: number) => {
      values.offset.value = index * CHUNK_TEXELS;
      void renderer.compute(kernel);
    },
    values
  };
};

/** The static sun shadow bake's uniforms. */
const sunBakeUniforms = () => ({
  bias: uniform(0.1),
  offset: uniform(0, 'uint'),
  rays: uniform(8, 'uint'),
  tanRadius: uniform(Math.tan((0.5 * Math.PI) / 180)),
  toSun: uniform(new Vector3(0, 1, 0))
});

/**
 * The static sun shadow bake (lighting-shadows.md 2): one `f32` per texel, the fraction of the sun disc's points whose
 * any-hit ray leaves every static occluder; display, target and previous copies, the blend `display = mix( previous,
 * target, t )` (ADR 0028 Decision 7). Rebaked on each `Sun` change through the scheduler (entry 11).
 */
// spec: docs/modern-rendering/lighting-shadows.md#2-static-sun-shadow-formerly-the-terrain-horizon-shadow
export const createStaticSunBake = (bvh: StaticBvh, grid: GridBuffers) => {
  const display = buffer(grid.count, 'float');
  const target = buffer(grid.count, 'float');
  const previous = buffer(grid.count, 'float');

  // Until the first bake shows, the ground is lit (1): no shadow is better than a black frame.
  (display.array as Float32Array).fill(1);

  const values = sunBakeUniforms();
  const ground = grid.groundNode();
  const normals = grid.normalsNode();
  const texel = wgsl`
    fn bz_staticSun( cell: u32, rays: u32, toSun: vec3f, tanRadius: f32, bias: f32, side: u32 ) -> f32 {
      let n = ${normals}[ cell ].xyz;
      if ( dot( n, toSun ) <= 0.0 ) {
        return 0.0;
      }
      let origin = ${ground}[ cell ].xyz + n * bias;
      let rotation = ${hashCellFn}( f32( cell % side ), f32( cell / side ) );
      var open = 0.0;
      for ( var i = 0u; i < rays; i = i + 1u ) {
        var ray: ${rayStruct};
        ray.origin = origin;
        ray.direction = ${sunDiscFn}( toSun, i, rays, tanRadius, rotation );
        ray.maxDist = 0.0;
        if ( !${bvh.raycastAnyHit}( ray ) ) {
          open = open + 1.0;
        }
      }
      return open / f32( rays );
    }
  `;
  const out = storage(target, 'float', grid.count);
  const kernel = Fn(() => {
    const cell = instanceIndex.add(values.offset);

    If(cell.lessThan(uint(grid.count)), () => {
      out
        .element(cell)
        .assign(
          texel(
            cell,
            values.rays,
            values.toSun,
            values.tanRadius,
            values.bias,
            uint(grid.grid.side)
          )
        );
    });
  })()
    .compute(CHUNK_TEXELS, [64])
    .setName('ambient: static sun shadow');
  const t = uniform(0);
  const displayOut = storage(display, 'float', grid.count);
  const previousOut = storage(previous, 'float', grid.count);
  const targetIn = storage(target, 'float', grid.count).toReadOnly();
  const previousIn = storage(previous, 'float', grid.count).toReadOnly();
  const displayIn = storage(display, 'float', grid.count).toReadOnly();
  /** `display = mix( previous, target, t )`, the whole grid. */
  const blendKernel = Fn(() => {
    const cell = instanceIndex;

    If(cell.lessThan(uint(grid.count)), () => {
      displayOut
        .element(cell)
        .assign(mix(previousIn.element(cell), targetIn.element(cell), t));
    });
  })()
    .compute(grid.count, [64])
    .setName('ambient: static sun shadow blend');
  /** `previous = display`, at the blend's start. */
  const keepKernel = Fn(() => {
    const cell = instanceIndex;

    If(cell.lessThan(uint(grid.count)), () => {
      previousOut.element(cell).assign(displayIn.element(cell));
    });
  })()
    .compute(grid.count, [64])
    .setName('ambient: static sun shadow keep');

  return {
    /** Writes `display` from the copies at blend parameter `at` (1: the target exactly). */
    blend: (renderer: WebGPURenderer, at: number) => {
      t.value = at;
      void renderer.compute(blendKernel);
    },
    chunks: Math.ceil(grid.count / CHUNK_TEXELS),
    display,
    /** Frees the buffers and the kernels. */
    dispose: () => {
      kernel.dispose();
      blendKernel.dispose();
      keepKernel.dispose();
      display.dispose();
      target.dispose();
      previous.dispose();
    },
    /** Copies what is shown into `previous` (the blend's start). */
    keep: (renderer: WebGPURenderer) => {
      void renderer.compute(keepKernel);
    },
    /** The display copy as a read-only node for the materials. */
    node: () => storage(display, 'float', grid.count).toReadOnly(),
    /** Runs chunk `index` into the target. */
    runChunk: (renderer: WebGPURenderer, index: number) => {
      values.offset.value = index * CHUNK_TEXELS;
      void renderer.compute(kernel);
    },
    target,
    values
  };
};
