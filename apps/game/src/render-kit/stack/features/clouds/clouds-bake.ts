// The cloud map bake (T-460; clouds.md section 3): two TSL compute dispatches into `rgba16float` storage textures, named
// for the Inspector. `clouds: bake shape` writes density (R) and thickness (G) from the tiling lattice noise of
// `clouds-math.ts` into a scratch map; `clouds: bake sun` samples it and writes R, G, the optical depth toward the sun
// (B, 32 steps from mid-column) and the ambient transmittance (A) into the cloud map. One may not read what it writes,
// hence two maps. They run at creation and again on a shape lever or a sun change, never per frame; sizes never change.
// The hash and the noise are WGSL functions (`wgslFn`): pcg3d on `vec3<u32>` wraps exactly as `Math.imul(...) >>> 0`
// does, so the GPU's R and G equal the CPU reference (`cloudColumn`) within half-float rounding, and the octave loop is
// unrolled with each octave's period a constant.
// spec: docs/modern-rendering/clouds.md#3-the-cloud-map
import {
  float,
  Fn,
  If,
  instanceIndex,
  int,
  ivec2,
  Loop,
  select,
  texture,
  textureStore,
  uint,
  uniform,
  vec2,
  vec4,
  wgslFn
} from 'three/tsl';
import {
  type ComputeNode,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  type Node,
  RepeatWrapping,
  StorageTexture,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import { CLOUD_SHAPE, MIN_SUN_SINE, SUN_BAKE_STEPS } from './clouds-math.ts';

/** pcg3d (clouds-math.ts `pcg3d`): WGSL `u32` arithmetic wraps modulo 2^32. */
const PCG3D = wgslFn(`
fn cloudsPcg3d( v: vec3<u32> ) -> vec3<u32> {
  var a = v * 1664525u + 1013904223u;
  a.x += a.y * a.z; a.y += a.z * a.x; a.z += a.x * a.y;
  a = a ^ ( a >> vec3<u32>( 16u ) );
  a.x += a.y * a.z; a.y += a.z * a.x; a.z += a.x * a.y;
  return a;
}`);

/** One octave of tiling gradient noise (clouds-math.ts `tilingNoise`, `gradient`, `fade`). */
const TILING_NOISE = wgslFn(
  `
fn cloudsTilingNoise( p: vec2<f32>, period: i32, seed: u32 ) -> f32 {
  let i = i32( floor( p.x ) );
  let j = i32( floor( p.y ) );
  let f = fract( p );
  let u = f * f * f * ( f * ( f * 6.0 - 15.0 ) + 10.0 );
  var corners: array<f32, 4>;
  for ( var k = 0; k < 4; k++ ) {
    let di = k & 1;
    let dj = k >> 1;
    let ci = ( ( ( i + di ) % period ) + period ) % period;
    let cj = ( ( ( j + dj ) % period ) + period ) % period;
    let h = cloudsPcg3d( vec3<u32>( u32( ci ), u32( cj ), seed ) );
    let g = vec2<f32>( f32( h.x >> 8u ), f32( h.y >> 8u ) ) / 8388608.0 - 1.0;
    corners[ k ] = dot( g, f - vec2<f32>( f32( di ), f32( dj ) ) );
  }
  let bottom = mix( corners[ 0 ], corners[ 1 ], u.x );
  let top = mix( corners[ 2 ], corners[ 3 ], u.x );
  return mix( bottom, top, u.y );
}`,
  [PCG3D as never]
);

/** The column's density and thickness (clouds-math.ts `cloudColumn`); the octave constants come from `CLOUD_SHAPE`. */
const COLUMN = wgslFn(
  `
fn cloudsColumn( uv: vec2<f32>, coverage: f32 ) -> vec2<f32> {
  var sum = 0.0;
  var amplitude = 0.5;
  var norm = 0.0;
  var cells = ${String(CLOUD_SHAPE.cells)};
  for ( var octave = 0; octave < ${String(CLOUD_SHAPE.octaves)}; octave++ ) {
    sum += amplitude * cloudsTilingNoise( uv * f32( cells ), cells, ${String(CLOUD_SHAPE.seed)}u + u32( octave ) );
    norm += amplitude;
    amplitude *= 0.5;
    cells *= 2;
  }
  let field = 0.5 + 0.5 * ( sum / norm ) * 1.6;
  let weather = 0.5 + 0.5 * cloudsTilingNoise( uv * ${String(CLOUD_SHAPE.weatherCells)}.0, ${String(CLOUD_SHAPE.weatherCells)}, ${String(CLOUD_SHAPE.seed + 97)}u );
  let local = saturate( coverage + ( weather - 0.5 ) * 0.5 );
  let density = saturate( ( field - ( 1.0 - local ) ) / max( local, 1e-4 ) );
  return vec2<f32>( density, sqrt( density ) );
}`,
  [TILING_NOISE as never]
);

/** A map: repeat-wrapped, linear, mipmapped half-float storage. */
const createMap = (size: number, name: string) => {
  const map = new StorageTexture(size, size);

  map.name = name;
  map.type = HalfFloatType;
  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;

  return map;
};

/** The bake's live inputs. */
export type CloudBakeValues = {
  readonly coverage: number;
  readonly density: number;
  readonly thickness: number;
  readonly toSun: readonly [number, number, number];
};

/** Creates the two maps and the two passes; `run` dispatches them. */
// spec: docs/modern-rendering/clouds.md#3-the-cloud-map
export const createCloudBake = (size: number, tileMetres: number) => {
  const scratch = createMap(size, 'clouds: scratch');
  const cloudMap = createMap(size, 'clouds: map');
  const coverage = uniform(0.45);
  const thickness = uniform(600);
  const sigma = uniform(0.01);
  const toSun = uniform(new Vector3(0, 1, 0));
  const tile = uniform(tileMetres);
  const count = size * size;
  /** The texel an invocation owns. */
  const cellOf = () =>
    ivec2(
      int(instanceIndex.mod(uint(size))),
      int(instanceIndex.div(uint(size)))
    );

  const shapePass = Fn(() => {
    If(instanceIndex.lessThan(uint(count)), () => {
      const cell = cellOf();
      const uv = vec2(cell).add(0.5).div(size);
      const column = COLUMN({ coverage, uv }) as unknown as Node<'vec2'>;

      textureStore(scratch, cell, vec4(column.x, column.y, 0, 0));
    });
  })()
    .compute(count)
    .setName('clouds: bake shape') as unknown as ComputeNode;

  const sunPass = Fn(() => {
    If(instanceIndex.lessThan(uint(count)), () => {
      const cell = cellOf();
      const uv = vec2(cell).add(0.5).div(size);
      // Explicit level 0: compute has no implicit derivatives.
      const here = texture(scratch, uv).level(float(0));
      // A sun at the horizontal never leaves the layer: the march clamps |l.y| (clouds-math.ts `sunOpticalDepth`).
      const ly = select(
        toSun.y.greaterThanEqual(0),
        toSun.y.max(float(MIN_SUN_SINE)),
        toSun.y.min(float(-MIN_SUN_SINE))
      ).toConst();
      const horizontal = toSun.xz.length().toConst();
      const along = toSun.xz.div(horizontal.max(1e-6)).div(tile).toConst();
      const start = here.g.mul(thickness).mul(0.5).toConst();
      // Up to the thickest column, or down to the base for a sun below the horizontal (time-of-day-weather.md 2.2).
      const ds = select(
        ly.greaterThanEqual(0),
        thickness.sub(start),
        start.negate()
      )
        .div(ly)
        .div(SUN_BAKE_STEPS)
        .toConst();
      const depth = float(0).toVar();

      Loop(SUN_BAKE_STEPS, ({ i }) => {
        const s = float(i).add(0.5).mul(ds);
        const column = texture(
          scratch,
          uv.add(along.mul(s.mul(horizontal)))
        ).level(float(0));
        const inside = column.g
          .mul(thickness)
          .sub(start.add(s.mul(ly)))
          .div(thickness.mul(0.05))
          .saturate();

        depth.addAssign(sigma.mul(column.r).mul(inside).mul(ds));
      });

      const above = here.g.mul(thickness).sub(start).max(0);
      const ambient = sigma.mul(here.r).mul(above).negate().exp();

      textureStore(
        cloudMap,
        cell,
        vec4(here.r, here.g, depth.min(float(64)), ambient)
      );
    });
  })()
    .compute(count)
    .setName('clouds: bake sun') as unknown as ComputeNode;

  return {
    cloudMap,
    /** Frees the passes and both maps. */
    dispose: () => {
      shapePass.dispose();
      sunPass.dispose();
      scratch.dispose();
      cloudMap.dispose();
    },
    /** Re-bakes with these values: the shape pass only when asked, then the sun pass. */
    run: (
      renderer: WebGPURenderer,
      values: CloudBakeValues,
      shape: boolean
    ) => {
      coverage.value = values.coverage;
      sigma.value = values.density * 0.01;
      thickness.value = values.thickness;
      toSun.value.set(values.toSun[0], values.toSun[1], values.toSun[2]);

      if (shape) void renderer.compute(shapePass);
      // The next sampled read regenerates the cloud map's mips (`mipmapsAutoUpdate`, r187 `Bindings.js:555-566`).
      void renderer.compute(sunPass);
    },
    scratch
  };
};

/** The bake: the success value of {@link createCloudBake}. */
export type CloudBake = ReturnType<typeof createCloudBake>;
