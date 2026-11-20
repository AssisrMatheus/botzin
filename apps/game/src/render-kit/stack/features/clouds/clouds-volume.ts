// The volumetric cloud slab of Clouds quality High and Ultra (T-460; clouds.md "High", "Ultra", raymarching.md): a
// tiling 3D noise volume baked once by compute (R Perlin-Worley, G B A Worley fbm at rising frequencies, the density
// model of `schneider-2015`), shaped by the same 2D cloud map the lower levels read (coverage R, column type G), lit by a
// short march toward the sun, two scattering octaves, powder and the anchored ambient. High marches it into a 512²
// hemi-octahedral sky map, 16 rows a frame over 32 frames, three maps in rotation (the newest blended in as the next is
// rendered, so no slice seam shows); Ultra marches it per pixel at a quarter of the frame per axis every frame, with a
// jittered start and, when the anti-aliasing setting is temporal, a history reprojected by direction (the clouds are
// kilometres away). The dome composites either one; the cloud shadow on the ground marches the same density toward the
// sun. Everything is created once per level and disposed with it; per frame only uniforms change.
// spec: docs/modern-rendering/clouds.md#high
import {
  Break,
  float,
  Fn,
  If,
  instanceIndex,
  int,
  interleavedGradientNoise,
  ivec2,
  ivec3,
  Loop,
  mix,
  screenUV,
  select,
  smoothstep,
  texture,
  texture3D,
  textureStore,
  uint,
  uniform,
  vec2,
  vec3,
  vec4,
  wgslFn
} from 'three/tsl';
import {
  HalfFloatType,
  LinearFilter,
  Matrix4,
  type Node,
  RepeatWrapping,
  Storage3DTexture,
  StorageTexture,
  UnsignedByteType,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import {
  type CloudUniforms,
  light,
  shellDistance,
  twoPhaseTap
} from './clouds-dome.ts';

/** The noise volume's side, texels (clouds.md: 128³; 64³ measured enough at these scales, a quarter of the bake). */
export const NOISE_SIZE = 64;

/** Metres one repeat of the shape noise spans; the detail noise repeats every {@link DETAIL_METRES}. */
export const SHAPE_METRES = 2400;
export const DETAIL_METRES = 420;

/** High's sky map side and rows per frame (clouds.md "Time slicing": 16 rows, 32 frames). */
export const SKY_MAP_SIZE = 512;
export const SKY_MAP_ROWS = 16;

/** The sun march's sample distances and lengths, metres (midpoint rule over 0-100-200-500-1000). */
const SUN_SAMPLES = [
  [50, 100],
  [150, 100],
  [350, 300],
  [750, 500]
] as const;

/** The longest view ray through the slab, metres (clouds.md: clip at 20 km). */
const MAX_RAY = 20_000;

/** pcg3d (as `clouds-bake.ts`); the 3D lattice hash, Perlin and Worley, all tiling at an integer period. */
const NOISE3 = wgslFn(`
fn cloudsNoise3( p: vec3<f32> ) -> vec4<f32> {
  var r = 0.0;
  var amp = 0.5;
  var norm = 0.0;
  var period = 4;
  for ( var o = 0; o < 4; o++ ) {
    r += amp * cloudsPerlin3( p * f32( period ), period, u32( o ) );
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  let perlin = 0.5 + 0.5 * r / norm;
  let w4 = cloudsWorley3( p * 4.0, 4, 11u );
  let w8 = cloudsWorley3( p * 8.0, 8, 12u );
  let w16 = cloudsWorley3( p * 16.0, 16, 13u );
  let w32 = cloudsWorley3( p * 32.0, 32, 14u );
  let wFbm = w4 * 0.625 + w8 * 0.25 + w16 * 0.125;
  // Perlin-Worley: Perlin remapped by the inverted Worley fbm (schneider-2015).
  let pw = saturate( ( perlin - ( wFbm - 1.0 ) ) / ( 2.0 - wFbm ) );
  return vec4<f32>( pw, w8 * 0.625 + w16 * 0.25 + w32 * 0.125, w16, w32 );
}
fn cloudsHash3( c: vec3<i32>, period: i32, seed: u32 ) -> vec3<f32> {
  let w = ( ( c % vec3<i32>( period ) ) + vec3<i32>( period ) ) % vec3<i32>( period );
  var a = vec3<u32>( u32( w.x ), u32( w.y ), u32( w.z ) + seed * 977u ) * 1664525u + 1013904223u;
  a.x += a.y * a.z; a.y += a.z * a.x; a.z += a.x * a.y;
  a = a ^ ( a >> vec3<u32>( 16u ) );
  a.x += a.y * a.z; a.y += a.z * a.x; a.z += a.x * a.y;
  return vec3<f32>( a >> vec3<u32>( 8u ) ) / 16777216.0;
}
fn cloudsPerlin3( p: vec3<f32>, period: i32, seed: u32 ) -> f32 {
  let i = vec3<i32>( floor( p ) );
  let f = fract( p );
  let u = f * f * f * ( f * ( f * 6.0 - 15.0 ) + 10.0 );
  var c: array<f32, 8>;
  for ( var k = 0; k < 8; k++ ) {
    let o = vec3<i32>( k & 1, ( k >> 1 ) & 1, k >> 2 );
    let g = normalize( cloudsHash3( i + o, period, seed ) * 2.0 - 1.0 + vec3<f32>( 1e-4 ) );
    c[ k ] = dot( g, f - vec3<f32>( o ) );
  }
  let x0 = mix( mix( c[ 0 ], c[ 1 ], u.x ), mix( c[ 2 ], c[ 3 ], u.x ), u.y );
  let x1 = mix( mix( c[ 4 ], c[ 5 ], u.x ), mix( c[ 6 ], c[ 7 ], u.x ), u.y );
  return mix( x0, x1, u.z ) * 1.15;
}
fn cloudsWorley3( p: vec3<f32>, period: i32, seed: u32 ) -> f32 {
  let i = vec3<i32>( floor( p ) );
  let f = fract( p );
  var d = 1e9;
  for ( var z = -1; z <= 1; z++ ) {
    for ( var y = -1; y <= 1; y++ ) {
      for ( var x = -1; x <= 1; x++ ) {
        let o = vec3<i32>( x, y, z );
        let r = vec3<f32>( o ) + cloudsHash3( i + o, period, seed ) - f;
        d = min( d, dot( r, r ) );
      }
    }
  }
  return 1.0 - saturate( sqrt( d ) );
}`);

/** Creates the noise volume and its one-time bake (`clouds: bake noise`). */
// spec: docs/modern-rendering/clouds.md#high
export const createNoiseVolume = () => {
  const volume = new Storage3DTexture(NOISE_SIZE, NOISE_SIZE, NOISE_SIZE);

  volume.name = 'clouds: noise';
  volume.type = UnsignedByteType;
  volume.wrapS = RepeatWrapping;
  volume.wrapT = RepeatWrapping;
  volume.wrapR = RepeatWrapping;
  volume.magFilter = LinearFilter;
  volume.minFilter = LinearFilter;

  const count = NOISE_SIZE ** 3;
  const bake = Fn(() => {
    If(instanceIndex.lessThan(uint(count)), () => {
      const x = int(instanceIndex.mod(uint(NOISE_SIZE)));
      const y = int(instanceIndex.div(uint(NOISE_SIZE)).mod(uint(NOISE_SIZE)));
      const z = int(instanceIndex.div(uint(NOISE_SIZE * NOISE_SIZE)));
      const uvw = vec3(x, y, z).add(0.5).div(NOISE_SIZE);

      textureStore(volume, ivec3(x, y, z), NOISE3({ p: uvw }));
    });
  })()
    .compute(count)
    .setName('clouds: bake noise');

  return {
    /** Frees the bake and the volume. */
    dispose: () => {
      bake.dispose();
      volume.dispose();
    },
    /** Runs the bake once. */
    run: (renderer: WebGPURenderer) => {
      void renderer.compute(bake);
    },
    volume
  };
};

/** The cloud density at a world point (the Horizon and Frostbite model over the shared cloud map). */
// spec: docs/modern-rendering/clouds.md#high
export const slabDensity = (
  map: StorageTexture,
  noise: Storage3DTexture,
  u: CloudUniforms,
  p: Node<'vec3'>,
  detail: boolean
) => {
  const weather = twoPhaseTap(map, p.xz, float(0), u);
  const hf = p.y.sub(u.base).div(u.thickness);
  const top = weather.g.max(0.35);
  const profile = smoothstep(0, 0.1, hf).mul(
    float(1).sub(smoothstep(top.mul(0.6), top, hf))
  );
  const drift = vec3(u.wind.x, 0, u.wind.y).mul(u.tile);
  const shape = texture3D(noise, p.add(drift).div(SHAPE_METRES), float(0));
  const fbm = shape.g.mul(0.625).add(shape.b.mul(0.25)).add(shape.a.mul(0.125));
  const base = shape.r.add(float(1).sub(fbm)).div(float(2).sub(fbm));
  const cover = smoothstep(0.05, 0.6, weather.r);
  const rho = base
    .mul(profile)
    .sub(float(1).sub(cover))
    .div(cover.max(0.05))
    .saturate()
    .mul(cover);

  if (!detail) return rho;

  const eroded = texture3D(
    noise,
    p.add(drift.mul(1.6)).div(DETAIL_METRES),
    float(0)
  ).g;

  return rho
    .sub(float(1).sub(eroded).mul(0.3).mul(float(1).sub(rho)))
    .saturate();
};

/**
 * Marches the slab from `origin` along unit `d`: `steps` jittered steps between the base and the top shells, the
 * energy-conserving integration, a four-sample sun march per lit step. Returns straight-alpha `vec4( colour, alpha )`.
 */
// spec: docs/modern-rendering/clouds.md#high
export const marchSlab = (
  map: StorageTexture,
  noise: Storage3DTexture,
  u: CloudUniforms,
  origin: Node<'vec3'>,
  d: Node<'vec3'>,
  steps: Node<'int'>,
  jitter: Node<'float'>
) => {
  const t0 = shellDistance(d, u.base, origin.y).toConst();
  const t1 = shellDistance(d, u.base.add(u.thickness), origin.y)
    .min(MAX_RAY)
    .toConst();
  const ds = t1.sub(t0).max(1).div(float(steps)).toConst();
  const mu = d.dot(u.toSun).toConst();
  const lit = vec3(0).toVar();
  const transmittance = float(1).toVar();

  If(d.y.greaterThan(0.005), () => {
    Loop({ end: steps, start: int(0), type: 'int' }, ({ i }) => {
      const t = t0.add(ds.mul(float(i).add(jitter)));
      const p = origin.add(d.mul(t)).toConst();
      const rho = slabDensity(map, noise, u, p, true).toConst();

      If(rho.greaterThan(0.002), () => {
        const sunDepth = float(0).toVar();

        for (const [metres, length] of SUN_SAMPLES) {
          sunDepth.addAssign(
            slabDensity(map, noise, u, p.add(u.toSun.mul(metres)), false)
              .mul(u.sigma)
              .mul(length)
          );
        }

        const hf = p.y.sub(u.base).div(u.thickness).saturate();
        const sigmaS = u.sigma.mul(rho).max(1e-6);
        const source = light(
          sunDepth,
          sigmaS.mul(u.thickness),
          hf,
          mix(float(0.45), float(1), hf),
          mu,
          u
        );
        const stepT = sigmaS.mul(ds).negate().exp();

        lit.addAssign(transmittance.mul(source.mul(float(1).sub(stepT))));
        transmittance.mulAssign(stepT);
      });

      If(transmittance.lessThan(0.02), () => {
        Break();
      });
    });
  });

  const alpha = float(1).sub(transmittance);

  return vec4(lit.div(alpha.max(1e-4)), alpha);
};

/** Upper-hemisphere direction to hemi-octahedral [0, 1]² (clouds-math.ts `hemiOctEncode`). */
export const hemiOctEncodeNode = (d: Node<'vec3'>) => {
  const n = d.x.abs().add(d.y.abs()).add(d.z.abs());
  const px = d.x.div(n);
  const pz = d.z.div(n);

  return vec2(px.add(pz).add(1).div(2), pz.sub(px).add(1).div(2));
};

/** Hemi-octahedral [0, 1]² to the direction (clouds-math.ts `hemiOctDecode`). */
export const hemiOctDecodeNode = (uv: Node<'vec2'>) => {
  const a = uv.x.mul(2).sub(1);
  const b = uv.y.mul(2).sub(1);
  const px = a.sub(b).div(2);
  const pz = a.add(b).div(2);
  const py = float(1).sub(px.abs()).sub(pz.abs()).max(0);

  return vec3(px, py, pz).normalize();
};

/** A half-float, linear, clamped storage map. */
const storageMap = (width: number, height: number, name: string) => {
  const map = new StorageTexture(width, height);

  map.name = name;
  map.type = HalfFloatType;
  map.magFilter = LinearFilter;
  map.minFilter = LinearFilter;

  return map;
};

/**
 * High: three hemi-octahedral sky maps around a bake origin, one being rendered 16 rows a frame, the other two shown
 * and blended by the slice's progress (clouds.md "Time slicing"). The origin is the camera at the start of each map.
 */
// spec: docs/modern-rendering/clouds.md#high
export const createSkyMaps = (
  map: StorageTexture,
  noise: Storage3DTexture,
  u: CloudUniforms,
  steps: number
) => {
  const maps = [0, 1, 2].map((index) =>
    storageMap(SKY_MAP_SIZE, SKY_MAP_SIZE, `clouds: sky map ${String(index)}`)
  );
  const slice = uniform(0, 'int');
  const origin = uniform(new Vector3());
  const weights = uniform(new Vector3(1, 0, 0));
  const count = SKY_MAP_SIZE * SKY_MAP_ROWS;
  const passes = maps.map((target) =>
    Fn(() => {
      If(instanceIndex.lessThan(uint(count)), () => {
        const x = int(instanceIndex.mod(uint(SKY_MAP_SIZE)));
        const y = int(instanceIndex.div(uint(SKY_MAP_SIZE))).add(
          slice.mul(SKY_MAP_ROWS)
        );
        const uv = vec2(x, y).add(0.5).div(SKY_MAP_SIZE);
        const d = hemiOctDecodeNode(uv);
        const jitter = interleavedGradientNoise(vec2(x, y));

        textureStore(
          target,
          ivec2(x, y),
          marchSlab(map, noise, u, origin, d, int(steps), jitter)
        );
      });
    })()
      .compute(count)
      .setName('clouds: sky map slice')
  );
  const weight = new Float32Array(3);
  let rendering = 0;
  let shownOld = 1;
  let shownNew = 2;
  let row = 0;
  let filled = 0;

  return {
    /** The composite: the shown maps at the view direction, weighted by the progress of the one being rendered. */
    composite: (d: Node<'vec3'>) => {
      const uv = hemiOctEncodeNode(d.max(vec3(-1, 0.001, -1)));
      const [a, b, c] = maps;

      if (a === undefined || b === undefined || c === undefined) return vec4(0);

      return texture(a, uv)
        .mul(weights.x)
        .add(texture(b, uv).mul(weights.y))
        .add(texture(c, uv).mul(weights.z));
    },
    /** Frees the passes and the maps. */
    dispose: () => {
      for (const pass of passes) pass.dispose();
      for (const target of maps) target.dispose();
    },
    /** Renders one slice; rotates the maps when one completes; writes the blend weights. Re-centres on the camera. */
    frame: (
      renderer: WebGPURenderer,
      camera: { readonly x: number; readonly y: number; readonly z: number }
    ) => {
      if (row === 0) origin.value.set(camera.x, camera.y, camera.z);
      slice.value = row;

      const pass = passes[rendering];

      if (pass !== undefined) void renderer.compute(pass);
      row += 1;

      if (row * SKY_MAP_ROWS >= SKY_MAP_SIZE) {
        row = 0;
        filled += 1;
        // The finished map becomes the newest shown; the oldest is rendered into next.
        const finished = rendering;

        rendering = shownOld;
        shownOld = shownNew;
        shownNew = finished;
      }

      // Until two maps exist, show the newest whole; then blend the older toward the newer over the next map's frames.
      const progress = filled < 2 ? 1 : (row * SKY_MAP_ROWS) / SKY_MAP_SIZE;
      // The preallocated weights (no array per frame).
      weight[0] = 0;
      weight[1] = 0;
      weight[2] = 0;
      weight[shownNew] = progress;
      weight[shownOld] = 1 - progress;
      weights.value.set(weight[0], weight[1], weight[2]);
    },
    /** Starts the rotation again (a re-bake: the sun or the shape changed). */
    restart: () => {
      row = 0;
      filled = 0;
    }
  };
};

/**
 * Ultra: the slab marched per pixel at a quarter of the frame per axis, every pixel every frame (a jittered start), and
 * with a temporal anti-aliasing setting a history twin blended in, reprojected by direction (raymarching.md rules 2
 * and 4). The dome samples the result at its screen position.
 */
// spec: docs/modern-rendering/clouds.md#ultra
export const createPixelMarch = (
  map: StorageTexture,
  noise: Storage3DTexture,
  u: CloudUniforms,
  options: {
    readonly scale: number;
    readonly steps: number;
    readonly temporal: boolean;
  }
) => {
  const projectionInverse = uniform(new Matrix4());
  const cameraWorld = uniform(new Matrix4());
  const previousViewProjection = uniform(new Matrix4());
  const eye = uniform(new Vector3());
  const frameIndex = uniform(0);
  const historyWeight = uniform(options.temporal ? 0.85 : 0);
  let width = 0;
  let height = 0;
  let targets: StorageTexture[] = [];
  let passes: ReturnType<typeof buildPass>[] = [];
  // The composite reads the march's target through one node, whose texture is swapped on a resize. The march always
  // writes the same target and a copy keeps the history (no alternating ping-pong: one pass name, one cost a frame).
  const placeholder = storageMap(1, 1, 'clouds: pixel march');
  const readOut = texture(placeholder);

  /** One pass: march into `write`, blend in `read` reprojected (the history). */
  const buildPass = (
    write: StorageTexture,
    read: StorageTexture,
    w: number,
    h: number
  ) =>
    Fn(() => {
      If(instanceIndex.lessThan(uint(w * h)), () => {
        const x = int(instanceIndex.mod(uint(w)));
        const y = int(instanceIndex.div(uint(w)));
        const uv = vec2(x, y).add(0.5).div(vec2(w, h));
        const ndc = vec2(uv.x.mul(2).sub(1), uv.y.mul(-2).add(1));
        const view = projectionInverse.mul(vec4(ndc, 1, 1));
        const d = cameraWorld.mul(vec4(view.xyz, 0)).xyz.normalize().toConst();
        // Interleaved gradient noise with a golden-ratio frame offset: only a history averages it away.
        const jitter = interleavedGradientNoise(
          vec2(x, y).add(frameIndex.mul(5.588238))
        ).toConst();
        const now = marchSlab(
          map,
          noise,
          u,
          eye,
          d,
          int(options.steps),
          jitter
        ).toConst();
        const clip = previousViewProjection.mul(vec4(d, 0));
        const back = vec2(
          clip.x.div(clip.w).mul(0.5).add(0.5),
          clip.y.div(clip.w).mul(-0.5).add(0.5)
        );
        const inside = clip.w
          .greaterThan(0)
          .and(back.x.greaterThan(0))
          .and(back.x.lessThan(1))
          .and(back.y.greaterThan(0))
          .and(back.y.lessThan(1));
        const history = texture(read, back).level(float(0));
        const blended = select(inside, mix(now, history, historyWeight), now);

        textureStore(write, ivec2(x, y), blended);
      });
    })()
      .compute(w * h)
      .setName('clouds: pixel march');

  /** The history copy: this frame's result becomes the next frame's history. */
  const buildCopy = (
    from: StorageTexture,
    to: StorageTexture,
    w: number,
    h: number
  ) =>
    Fn(() => {
      If(instanceIndex.lessThan(uint(w * h)), () => {
        const at = ivec2(
          int(instanceIndex.mod(uint(w))),
          int(instanceIndex.div(uint(w)))
        );

        textureStore(to, at, texture(from).load(at));
      });
    })()
      .compute(w * h)
      .setName('clouds: pixel history');

  /** (Re)creates the targets and passes for a drawing buffer of `bufferWidth` x `bufferHeight`. */
  const resize = (bufferWidth: number, bufferHeight: number) => {
    for (const pass of passes) pass.dispose();
    for (const target of targets) target.dispose();
    width = Math.max(1, Math.ceil(bufferWidth / options.scale));
    height = Math.max(1, Math.ceil(bufferHeight / options.scale));
    targets = [0, 1].map((index) =>
      storageMap(width, height, `clouds: pixel march ${String(index)}`)
    );

    const [a, b] = targets;

    if (a === undefined || b === undefined) return;

    // `a` is the march's output, `b` the history it reads.
    passes = [buildPass(a, b, width, height), buildCopy(a, b, width, height)];
    readOut.value = a;
  };

  let bufferW = 0;
  let bufferH = 0;

  return {
    /** The composite: the newest target at the fragment's screen position (bilinear: the sky has no depth edge). */
    composite: () => readOut.sample(screenUV),
    /** What a test reads: the target size, the scale, the steps and whether a history is kept. */
    describe: () => ({
      height,
      scale: options.scale,
      steps: options.steps,
      temporal: options.temporal,
      width
    }),
    /** Frees the passes and the targets. */
    dispose: () => {
      for (const pass of passes) pass.dispose();
      for (const target of targets) target.dispose();
      placeholder.dispose();
    },
    /** Marches this frame (after a resize when the buffer changed), then records the camera for the next history. */
    frame: (
      renderer: WebGPURenderer,
      camera: {
        readonly matrixWorld: Matrix4;
        readonly matrixWorldInverse: Matrix4;
        readonly position: Vector3;
        readonly projectionMatrix: Matrix4;
        readonly projectionMatrixInverse: Matrix4;
      },
      buffer: { readonly x: number; readonly y: number }
    ) => {
      if (buffer.x !== bufferW || buffer.y !== bufferH) {
        bufferW = buffer.x;
        bufferH = buffer.y;
        resize(bufferW, bufferH);
      }

      projectionInverse.value.copy(camera.projectionMatrixInverse);
      cameraWorld.value.copy(camera.matrixWorld);
      eye.value.copy(camera.position);
      frameIndex.value = (frameIndex.value + 1) % 64;

      const [march, copy] = passes;

      if (march !== undefined) void renderer.compute(march);
      if (options.temporal && copy !== undefined) void renderer.compute(copy);
      // The direction-only reprojection of the next frame reads this frame's view and projection.
      previousViewProjection.value.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse
      );
    }
  };
};

/** The cloud shadow from the slab's density (High, Ultra): four samples where the sun ray crosses the slab. */
// spec: docs/modern-rendering/clouds.md#8-cloud-shadows
export const slabShadowNode = (
  map: StorageTexture,
  noise: Storage3DTexture,
  u: CloudUniforms,
  point: Node<'vec3'>
) => {
  const ly = u.toSun.y.max(0.05);
  // A plain sum of expressions: this node is built outside any `Fn`, where a variable's assignments have no stack to
  // land in (a `toVar` with `addAssign` here silently kept 0: no shadow, T-460 attempt 2's first High and Ultra frames).
  let depth: Node<'float'> = float(0);

  for (let k = 0; k < 4; k += 1) {
    const height = u.base.add(u.thickness.mul((k + 0.5) / 4));
    const along = height.sub(point.y).div(ly);

    depth = depth.add(
      slabDensity(map, noise, u, point.add(u.toSun.mul(along)), false)
    );
  }

  const transmittance = depth
    .mul(u.sigma)
    .mul(u.thickness.div(4).div(ly))
    .min(64)
    .negate()
    .exp();

  return mix(float(1), transmittance, u.shadowStrength.mul(u.shadowFade));
};

export type PixelMarch = ReturnType<typeof createPixelMarch>;
/** Re-exported for typing the composite's inputs. */
export type SkyMaps = ReturnType<typeof createSkyMaps>;
