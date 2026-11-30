// The Modern liquid surface's shader (T-461, T-517; water.md "Liquids as built"): a forward hook on the Classic water
// material that preserves the original surface texture, opacity and shore transition (`classic.premultiplied` and
// `classic.coverage`) at every quality level, adding Modern wave geometry (FFT vertex displacement, shore attenuation
// and ripples for water/acid; slow viscous swell for lava) and at most a subtle wave-normal slope shade (±8 %, hue
// unchanged) plus a tightly capped sun glint (off on lava and murky swamp water). Lava emissive comes from the bright
// texels of the original `lavapool` texture. Built once per surface and level; every per-frame value is a uniform.
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
import {
  abs,
  cameraPosition,
  clamp,
  cos,
  dot,
  float,
  floor,
  Fn,
  fwidth,
  int,
  ivec2,
  length,
  max,
  min,
  mix,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  select,
  sin,
  smoothstep,
  tanh,
  texture,
  uniform,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  type DataTexture,
  type Node,
  type StorageTexture,
  Vector2,
  Vector3
} from 'three/webgpu';

import type {
  LiquidClassicNodes,
  LiquidHook,
  LiquidSurface
} from '../../../world/liquid-surface.ts';
import type { RippleField, WaveCascades } from './liquid-compute.ts';
import type { LiquidPlan } from './liquid-params.ts';

import { WARP_MARGIN } from '../../../world/water-eye.ts';
import { FLUID_SPACE_OFFSET } from '../../../world/world-environment.ts';
import { classicSurfaceThroughOutput } from '../liquid-output.ts';
import { RIPPLE_TEXEL } from './liquid-compute.ts';

/** Camera-following warped grid radius, metres (water.md section 6: covers a 512 m block diagonal from any corner). */
export const WATER_GRID_RADIUS = 724;
/** Linear centre warp coefficient (water.md section 6: 0.25 m centre spacing at Q=256, ~16 m at rim). */
export const WATER_GRID_WARP_A = 0.044;

/** World-space spacing at the centre of a `quads x quads` warped grid, metres (camera snap step). */
export const waterGridCentreSpacing = (quads: number) =>
  WATER_GRID_RADIUS * (2 / Math.max(1, quads)) * WATER_GRID_WARP_A;

/**
 * Builds the shared `quads x quads` unit grid `[-1, 1]^2` for the camera-following Modern water surface (T-517 Part F,
 * water.md section 6). Counter-clockwise winding viewed from `+Y` matches Classic `water.ts` so `FrontSide`/`BackSide`
 * underwater flips work identically.
 */
// spec: docs/modern-rendering/water.md#6-displacement-height-on-the-classic-grid-medium-a-camera-following-grid-high-ultra
export const createWaterGridGeometry = (quads: number) => {
  const n = Math.max(2, Math.floor(quads));
  const stride = n + 1;
  const positions = new Float32Array(stride * stride * 3);

  for (let iz = 0; iz <= n; iz += 1) {
    const v = (iz / n) * 2 - 1;

    for (let ix = 0; ix <= n; ix += 1) {
      const u = (ix / n) * 2 - 1;
      const at = (iz * stride + ix) * 3;

      positions[at] = u;
      positions[at + 1] = 0;
      positions[at + 2] = v;
    }
  }

  const indices = new Uint32Array(n * n * 6);
  let cursor = 0;

  for (let iz = 0; iz < n; iz += 1) {
    for (let ix = 0; ix < n; ix += 1) {
      const v00 = iz * stride + ix;
      const v10 = v00 + 1;
      const v01 = v00 + stride;
      const v11 = v01 + 1;

      // +Y upward normal (`(v01 - v00) x (v10 - v00) = +Y`), matching `water.ts`.
      indices[cursor] = v00;
      indices[cursor + 1] = v01;
      indices[cursor + 2] = v10;
      indices[cursor + 3] = v10;
      indices[cursor + 4] = v01;
      indices[cursor + 5] = v11;
      cursor += 6;
    }
  }

  const geometry = new BufferGeometry();

  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));

  return geometry;
};

/** The uniforms every surface of a built level reads, written once a frame from the `liquids` tuning and the sun. */
export const createLiquidUniforms = () => ({
  acidViscosity: uniform(0.45),
  /** The foam's ambient light (T-482; written only while the foam is built). */
  ambient: uniform(new Vector3(0.3, 0.32, 0.35)),
  foamBrightness: uniform(1.6),
  foamCore: uniform(0.15),
  foamEdge: uniform(0.5),
  foamScale: uniform(6),
  foamShallowDepth: uniform(0.8),
  foamShoreBand: uniform(4),
  foamShoreSpacing: uniform(0.6),
  foamStrandWidth: uniform(1.55),
  foamStrength: uniform(1),
  /** Snapped camera `(x, z)` centre of the camera-following warped grid, scene axes (T-517 Part F). */
  gridCenter: uniform(new Vector2(0, 0)),
  heightScale: uniform(1),
  lavaGlow: uniform(1.4),
  lavaWaveScale: uniform(0.25),
  lowSlope: uniform(0.06),
  openWaterFoam: uniform(0),
  roughnessBase: uniform(0.02),
  shoreFoam: uniform(1),
  shoreWaveHeight: uniform(0.3),
  /** The sun's colour times its intensity, linear. */
  sunColour: uniform(new Vector3(1, 1, 1)),
  /** Toward the sun, scene axes. */
  sunDirection: uniform(new Vector3(0.3, 0.8, 0.2)),
  sunIntensity: uniform(1),
  time: uniform(0),
  waveGlint: uniform(0.14),
  waveGlintRoughness: uniform(0.22),
  waveSlopeShade: uniform(0.08),
  windCos: uniform(1),
  windSin: uniform(0)
});

/** A built level's shared uniforms. */
export type LiquidUniforms = ReturnType<typeof createLiquidUniforms>;

/** What one surface's hook is built from. */
export type SurfaceContext = {
  /** The bed's metric depth texture over the surface's region (half-float metres). */
  readonly bed: DataTexture;
  readonly cascades: undefined | WaveCascades;
  /** The per-surface flow drift, metres (the wave frame moves with it). */
  readonly drift: ReturnType<typeof uniform<'vec2'>>;
  /** Shared camera-following warped grid geometry (`medium`..`ultra` water/acid, T-517 Part F), or `undefined`. */
  readonly grid?: BufferGeometry;
  /** The baked T-482 foam pattern, only while `liquids.foam` builds the foam (T-517 Part H). */
  readonly pattern?: StorageTexture;
  readonly plan: LiquidPlan;
  readonly ripples: RippleField | undefined;
  readonly u: LiquidUniforms;
};

/** The bed depth texture's texels a side (`liquids.ts` `BED_SIZE`). */
const BED_TEXELS = 512;

/** A step whose ramp is at least `minimum` wide (and a pixel at any distance): soft foam edges (owner, 2026-11-20). */
const softstep = (edge: Node<'float'>, x: Node<'float'>, minimum: number) => {
  const w = max(fwidth(x).mul(0.7), minimum);

  return smoothstep(edge.sub(w), edge.add(w), x);
};

/** Rotates a 2-vector by the angle whose cosine and sine are given. */
const rotate = (v: Node<'vec2'>, c: Node<'float'>, s: Node<'float'>) =>
  vec2(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)));

/** Low's analytic wave trains: direction offset from the wind (radians), wavelength (m), share of the slope. */
const LOW_TRAINS = [
  [0, 7.1, 1],
  [0.45, 3.3, 0.7],
  [-0.7, 1.7, 0.5],
  [1.15, 0.9, 0.35]
] as const;

/**
 * Playable-scale directional swell trains driven by each map's mission `waveMagnitude` and `distortGridScale` (T-517
 * Part F): `[angleOffsetRad, baseWavelengthM, amplitudeShare, choppiness]`. Scaled by `surface.waveAmplitude` (0 on
 * calm `swamp`, 0.5 m on `world_1`/`iceland`/`world_5`/`metalworld_2`, 1.0 m on `world_3`) so wave crests and troughs
 * read cleanly in a still frame at `medium`..`ultra` without changing the Classic surface texture or hue.
 */
const MISSION_WAVE_TRAINS = [
  [0, 18, 0.36, 0.45],
  [0.58, 10.5, 0.24, 0.4],
  [-0.76, 5.6, 0.13, 0.35]
] as const;

/**
 * Slow viscous swell trains for lava (T-517): direction offset (rad), wavelength (m), base amplitude (m), angular speed
 * (rad/s). Scaled by `lavaWaveScale` (~0.25, giving roughly a quarter of the water wave height).
 */
const LAVA_SWELL = [
  [0.3, 28, 0.32, 0.35],
  [-0.9, 17, 0.2, 0.45],
  [1.8, 11, 0.12, 0.55]
] as const;

/** Whether a block's name marks murky brown swamp water, which keeps sun glint off (T-517). */
export const isMurkySurface = (name: string) => /swamp|mud|brown/i.test(name);

/** Subtle ±slope shading from the wave normal around the flat up normal (hue unchanged; 1 when flat, capped ±strength). */
const slopeShadeOf = (
  normal: Node<'vec3'>,
  sunDirection: Node<'vec3'>,
  strength: Node<'float'>
) => {
  const delta = dot(normal, sunDirection).sub(sunDirection.y);

  return float(1).add(clamp(delta.mul(5), -1, 1).mul(strength));
};

/**
 * Mission-driven wavelength scale from `DistortGridScale` (0.1 on `world_1`/`iceland`/`metalworld_2` -> 1.0, 0.2 on
 * `world_3` -> 1.25 for broader ocean swells, clamped to `[0.75, 1.5]`).
 */
export const missionWavelengthScale = (
  distortGridScale: number | undefined,
  waveAmplitude: number
) => {
  const fromDistort =
    distortGridScale !== undefined && distortGridScale > 0
      ? 1 + Math.min(0.35, Math.max(-0.2, (distortGridScale - 0.1) * 2.5))
      : 1;
  const fromAmp = 0.85 + Math.min(0.4, waveAmplitude * 0.3);

  return Math.min(1.5, Math.max(0.75, fromDistort * fromAmp));
};

/** Builds the Modern hook of one surface (water and acid share the FFT waves; lava takes a slow viscous swell). */
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
export const createSurfaceHook = (
  surface: LiquidSurface,
  context: SurfaceContext
): LiquidHook => {
  const { bed, cascades, drift, grid, pattern, plan, ripples, u } = context;
  // T-517 Part H: the T-482 foam nodes exist only while the `liquids.foam` lever builds them.
  const foamOn = plan.foam !== 'none' && pattern !== undefined;
  const { region, waveAmplitude } = surface;
  const acid = surface.kind === 'acid';
  const murky = isMurkySurface(surface.name);
  const wavelengthScale = missionWavelengthScale(
    surface.distortGridScale,
    waveAmplitude
  );
  const viscosity = acid ? u.acidViscosity : float(1);

  /** The bed depth texture's uv of a scene point (fluid space over the region, Torque y = scene -z). */
  const bedUv = (x: Node<'float'>, z: Node<'float'>) =>
    vec2(
      x.add(FLUID_SPACE_OFFSET - region.x0).div(region.sizeX),
      z
        .negate()
        .add(FLUID_SPACE_OFFSET - region.y0)
        .div(region.sizeY)
    );
  /** The wave frame of a scene xz: rotated into the spectrum's +x by the wind, then moved by the flow. */
  const waveFrame = (xz: Node<'vec2'>) =>
    rotate(xz, u.windCos, u.windSin.negate()).add(drift);

  /** Directional bank swell phase for calm blocks that need a moving waterline. */
  const swashPhase = (p: Node<'vec2'>) => p.x.mul(0.045).sub(u.time.mul(0.9));

  if (surface.kind === 'lava') return lavaHook(context, bedUv, waveFrame);

  const fineGrid = grid !== undefined && plan.gridQuads !== null;
  const quads = plan.gridQuads ?? 128;
  const minX = region.x0 - FLUID_SPACE_OFFSET;
  const maxX = minX + region.sizeX;
  const minZ = -(region.y0 + region.sizeY - FLUID_SPACE_OFFSET);
  const maxZ = -(region.y0 - FLUID_SPACE_OFFSET);

  /**
   * Vertex wave displacement (T-517 Part F, water.md section 6): on `medium`..`ultra` with the camera-following warped
   * grid, maps unit `(u, v)` to world `(wx, wz)`, adds mission-driven playable wave trains plus choppy FFT cascades
   * (both depth-faded at shore and grid-density-faded at distance), and preserves the Classic near-eye warp safety.
   */
  // spec: docs/modern-rendering/water.md#6-displacement-height-on-the-classic-grid-medium-a-camera-following-grid-high-ultra
  const position =
    cascades === undefined || plan.fft === null
      ? undefined
      : (classic: LiquidClassicNodes) => {
          let baseX: Node<'float'>;
          let baseY: Node<'float'>;
          let baseZ: Node<'float'>;
          let gridSpacing: Node<'float'> | undefined;

          if (fineGrid) {
            const uCoord = positionLocal.x;
            const vCoord = positionLocal.z;
            const warpX = uCoord.mul(
              float(WATER_GRID_WARP_A).add(
                uCoord.mul(uCoord).mul(1 - WATER_GRID_WARP_A)
              )
            );
            const warpZ = vCoord.mul(
              float(WATER_GRID_WARP_A).add(
                vCoord.mul(vCoord).mul(1 - WATER_GRID_WARP_A)
              )
            );
            const rawX = u.gridCenter.x.add(warpX.mul(WATER_GRID_RADIUS));
            const rawZ = u.gridCenter.y.add(warpZ.mul(WATER_GRID_RADIUS));

            baseX = surface.wrapsPeriod ? rawX : clamp(rawX, minX, maxX);
            baseZ = surface.wrapsPeriod ? rawZ : clamp(rawZ, minZ, maxZ);
            baseY = float(surface.surfaceY);

            const m = max(abs(uCoord), abs(vCoord));

            gridSpacing = float((WATER_GRID_RADIUS * 2) / quads).mul(
              float(WATER_GRID_WARP_A).add(
                m.mul(m).mul(3 * (1 - WATER_GRID_WARP_A))
              )
            );
          } else {
            baseX = classic.position.x;
            baseY = classic.position.y;
            baseZ = classic.position.z;
          }

          const p = waveFrame(vec2(baseX, baseZ));
          const metres = texture(bed, bedUv(baseX, baseZ))
            .level(float(0))
            .r.max(0);
          let dispX: Node<'float'> = float(0);
          let dispY: Node<'float'> = float(0);
          let dispZ: Node<'float'> = float(0);

          // Mission-driven playable wave trains (zero when mission `waveMagnitude` is 0, e.g. calm `swamp`).
          if (waveAmplitude > 0) {
            const timeScale = acid ? 0.5 : 1;

            for (const [angle, baseLen, share, chop] of MISSION_WAVE_TRAINS) {
              const wavelength = baseLen * wavelengthScale;
              const k = (2 * Math.PI) / wavelength;
              const omega = Math.sqrt(9.81 * k) * timeScale;
              const dir = vec2(Math.cos(angle), Math.sin(angle));
              const phase = dot(dir, p).mul(k).sub(u.time.mul(omega));
              const fade = tanh(min(metres.mul(2 * k), 10));
              const gridFade =
                gridSpacing === undefined
                  ? float(1)
                  : smoothstep(wavelength / 2, wavelength / 4, gridSpacing);
              const amp = float(waveAmplitude * share)
                .mul(fade)
                .mul(gridFade);

              dispY = dispY.add(sin(phase).mul(amp));
              if (fineGrid) {
                const horiz = cos(phase).mul(amp.mul(chop));

                dispX = dispX.sub(dir.x.mul(horiz));
                dispZ = dispZ.sub(dir.y.mul(horiz));
              }
            }
          }

          // Live FFT cascades (height + choppy horizontal on the fine grid, faded where vertices coarsen).
          for (let c = 0; c < (plan.fft?.heightCascades ?? 0); c += 1) {
            const length = cascades.lengths[c] ?? 1;
            const bandLambda = length / 6;
            // tanh(10) already rounds to 1 in f32; capping avoids Metal fast-tanh overflow on deep water.
            const fade = tanh(
              min(metres.mul((2 * 2 * Math.PI) / bandLambda), 10)
            );
            const gridFade =
              gridSpacing === undefined
                ? float(1)
                : smoothstep(length / 8, length / 16, gridSpacing);
            const sample = texture(cascades.displacement, p.div(length))
              .level(float(0))
              .depth(int(c));
            const weight = fade.mul(gridFade);

            dispY = dispY.add(sample.y.mul(weight));
            if (fineGrid) {
              dispX = dispX.add(sample.x.mul(weight));
              dispZ = dispZ.add(sample.z.mul(weight));
            }
          }

          // Preserve authored swell; calm blocks (`waveAmplitude = 0`) still get a gentle waterline motion.
          if (!acid) {
            const swash = sin(swashPhase(p))
              .mul(max(u.shoreWaveHeight.sub(waveAmplitude), 0))
              .mul(
                smoothstep(
                  0,
                  Math.max(surface.shoreDepth, 1e-3),
                  metres
                ).oneMinus()
              );

            dispY = dispY.add(swash);
          }

          const scale = u.heightScale.mul(viscosity);
          const worldHoriz = fineGrid
            ? rotate(vec2(dispX, dispZ).mul(scale), u.windCos, u.windSin)
            : vec2(0, 0);
          const waveY = baseY.add(dispY.mul(scale));

          if (!fineGrid) {
            return vec3(baseX, waveY, baseZ);
          }

          // Near-eye safety warp (`water.ts:498-521`, `WARP_MARGIN`) so fine-grid crests never cut the camera glass.
          const eyeDist = length(vec3(baseX, baseY, baseZ).sub(cameraPosition));
          const warpRange = float(32);
          const warpStep = float(16);
          const warpY = cameraPosition.y.add(
            select(
              classic.eyeAbove.greaterThan(0.5),
              float(-WARP_MARGIN),
              float(WARP_MARGIN)
            )
          );
          const crosses = select(
            classic.eyeAbove.greaterThan(0.5),
            waveY.greaterThan(warpY),
            waveY.lessThan(warpY)
          );
          const warpFactor = select(
            eyeDist.lessThan(warpStep),
            float(1),
            eyeDist.negate().add(warpRange).div(warpStep).clamp(0, 1)
          );
          const safeY = select(
            crosses.and(eyeDist.lessThan(warpRange)),
            waveY.mul(warpFactor.oneMinus()).add(warpY.mul(warpFactor)),
            waveY
          );

          return vec3(baseX.add(worldHoriz.x), safeY, baseZ.add(worldHoriz.y));
        };

  /** The ripple height at a world texel (0 outside the window), from the slot the last step wrote. */
  const rippleAt = (w: Node<'ivec2'>) => {
    if (ripples === undefined) return float(0);

    const size = ripples.size;
    const local = w.sub(ripples.uniforms.origin);
    const inside = local.x
      .greaterThanEqual(0)
      .and(local.y.greaterThanEqual(0))
      .and(local.x.lessThan(size))
      .and(local.y.lessThan(size));
    const t = w.mod(size).add(size).mod(size);
    const index = ripples.uniforms.latest
      .mul(size * size)
      .add(t.y.mul(size).add(t.x).toUint());

    return inside.select(ripples.heights.element(index), 0);
  };

  /** The surface normal (scene axes) and its slope-variance roughness at a scene xz. */
  const surfaceAt = (xz: Node<'vec2'>) => {
    let slope: Node<'vec2'> = vec2(0, 0);
    let lost: Node<'float'> = float(0);
    let whitecap: Node<'float'> = float(0);

    if (cascades === undefined) {
      // Low: four analytic trains along the wind (the cheap normal animation).
      for (const [offset, wavelength, share] of LOW_TRAINS) {
        const k = (2 * Math.PI) / wavelength;
        const omega = Math.sqrt(9.81 * k);
        const angleCos = Math.cos(offset);
        const angleSin = Math.sin(offset);
        const direction = rotate(
          vec2(angleCos, angleSin),
          u.windCos,
          u.windSin
        );
        const phase = dot(direction, xz)
          .mul(k)
          .sub(u.time.mul(omega * (acid ? 0.5 : 1)));

        slope = slope.add(direction.mul(cos(phase).mul(u.lowSlope.mul(share))));
      }
    } else {
      const p = waveFrame(xz);
      const metres = texture(bed, bedUv(xz.x, xz.y)).r.max(0);
      let frame: Node<'vec2'> = vec2(0, 0);

      // Exact slopes of the mission-driven playable wave trains so shading and glint match vertex crests.
      if (waveAmplitude > 0) {
        const timeScale = acid ? 0.5 : 1;

        for (const [angle, baseLen, share] of MISSION_WAVE_TRAINS) {
          const wavelength = baseLen * wavelengthScale;
          const k = (2 * Math.PI) / wavelength;
          const omega = Math.sqrt(9.81 * k) * timeScale;
          const dir = vec2(Math.cos(angle), Math.sin(angle));
          const phase = dot(dir, p).mul(k).sub(u.time.mul(omega));
          const fade = tanh(min(metres.mul(2 * k), 10));
          const dh = cos(phase)
            .mul(waveAmplitude * share * k)
            .mul(fade);

          frame = frame.add(dir.mul(dh));
        }
      }

      cascades.lengths.forEach((length, c) => {
        const at = p.div(length);
        // Texels per pixel: a cascade finer than the pixel fades out and its slope variance becomes roughness.
        const footprint = length2(fwidth(at)).mul(cascades.n);
        const keep = smoothstep(2, 0.5, footprint);
        const m = texture(cascades.slopes, at).depth(int(c));

        frame = frame.add(m.xy.mul(keep));
        lost = lost.add(m.z.add(m.w).mul(keep.oneMinus()));
        // T-482 crest foam history (only while the foam is built, T-517 Part H).
        if (foamOn)
          whitecap = whitecap.add(
            texture(cascades.displacement, at).depth(int(c)).w.mul(keep)
          );
      });
      slope = rotate(frame, u.windCos, u.windSin);
    }

    if (acid) slope = slope.mul(u.acidViscosity);

    if (ripples !== undefined) {
      const w = ivec2(floor(xz.div(RIPPLE_TEXEL)));
      const sx = rippleAt(w.add(ivec2(1, 0))).sub(rippleAt(w.sub(ivec2(1, 0))));
      const sz = rippleAt(w.add(ivec2(0, 1))).sub(rippleAt(w.sub(ivec2(0, 1))));

      slope = slope.add(vec2(sx, sz).div(2 * RIPPLE_TEXEL));
    }

    slope = slope.mul(u.heightScale.clamp(0, 1));

    return {
      normal: normalize(vec3(slope.x.negate(), 1, slope.y.negate())),
      roughness: clamp(
        u.roughnessBase.add(pow(lost.mul(0.5).add(1e-8), 0.25)),
        0.02,
        1
      ),
      whitecap
    };
  };

  /**
   * The T-482 cartoon two-tone shore and open-water foam (water.md "Foam look and pattern"), restored from before T-517
   * behind the `liquids.foam` lever (T-517 Part H; off by default): its colour and coverage at a scene xz. Without the
   * pre-pass depth (no refraction since T-517) the water depth is the bed's metric depth alone. Built only while the
   * foam is on.
   */
  // spec: docs/modern-rendering/water.md#foam-behind-a-lever-t-517-part-h
  const foamAt = (
    xz: Node<'vec2'>,
    normal: Node<'vec3'>,
    whitecap: Node<'float'>,
    foamPattern: StorageTexture
  ) => {
    const at = waveFrame(xz).div(u.foamScale);
    const fields =
      plan.foam === 'layers'
        ? max(
            texture(foamPattern, at),
            texture(foamPattern, at.mul(0.62).add(0.37))
          )
        : texture(foamPattern, at);
    const bedMetres = texture(bed, bedUv(xz.x, xz.y)).r.max(0);
    // The horizontal distance from the waterline, from the bed's depth and its slope (central differences of the bed
    // depth texture, two of its texels apart and at least 1 m; owner, 2026-11-20).
    const step = Math.max(
      1,
      (2 * Math.max(region.sizeX, region.sizeY)) / BED_TEXELS
    );
    /** The bed's depth `dx`, `dz` metres from this point. */
    const bedAt = (dx: number, dz: number) =>
      texture(bed, bedUv(xz.x.add(dx), xz.y.add(dz))).r;
    const gradient = vec2(
      bedAt(step, 0).sub(bedAt(-step, 0)),
      bedAt(0, step).sub(bedAt(0, -step))
    ).div(2 * step);
    const slope = max(length(gradient), 0.005);
    const waterDepth = bedMetres;
    const fromShore = bedMetres.div(slope);
    // Larger authored waves break farther out and in deeper water.
    const surfReach = u.foamShoreBand.mul(1 + waveAmplitude * waveAmplitude);
    const breakerDepth = u.foamShallowDepth.mul(
      1 + 2.5 * waveAmplitude * waveAmplitude
    );
    const shore = smoothstep(0, surfReach, fromShore)
      .oneMinus()
      .mul(smoothstep(0, max(breakerDepth, 1e-3), waterDepth).oneMinus())
      .mul(u.foamShallowDepth.greaterThan(0).select(1, 0));
    // Bend the crest slightly along the bank: the baked cell walls in along-bank and across-bank coordinates.
    const meander = texture(foamPattern, at.mul(0.37)).a;
    const across = fromShore.div(surfReach);
    const wash = across.sub(meander.mul(0.1).add(0.035));
    const along = xz.div(u.foamScale).mul(0.42);
    const cross = wash.mul(0.92).add(meander.mul(0.12)).add(u.time.mul(0.035));
    const warpedCells = mix(
      texture(foamPattern, vec2(along.y, cross)).a,
      texture(foamPattern, vec2(along.x, cross)).a,
      smoothstep(0.35, 0.75, gradient.y.abs().div(slope))
    );
    const weave = smoothstep(
      0.07,
      0.27,
      abs(warpedCells.sub(0.54)).div(u.foamStrandWidth)
    ).oneMinus();
    const lip = smoothstep(0.01, 0.095, wash.abs().div(u.foamStrandWidth))
      .oneMinus()
      .mul(meander.mul(0.5).add(0.68));
    const lace = weave
      .mul(smoothstep(0.1, 0.88, across).oneMinus())
      .mul(meander.mul(0.48).add(1.05));
    const phase = waterDepth
      .div(u.foamShoreSpacing)
      .add(u.time.mul(0.15))
      .add(meander);
    const wisp =
      plan.foam === 'layers'
        ? softstep(float(0.72), cos(phase.mul(2 * Math.PI)), 0.15)
            .mul(weave)
            .mul(meander)
            .mul(0.85)
        : float(0);
    // Larger breakers leave gaps between impact sites even at the cliff face.
    const impact = texture(foamPattern, xz.div(13).add(u.time.mul(0.013))).r;
    const impactCoverage = mix(
      float(1),
      smoothstep(0.42, 0.62, impact),
      Math.min(1, Math.max(0, (waveAmplitude - 0.5) * 2))
    );
    const shoreField = max(lip, max(lace, wisp))
      .add(fields.g.mul(0.45))
      .mul(shore)
      .mul(impactCoverage);
    const grains = texture(
      foamPattern,
      waveFrame(xz)
        .sub(vec2(u.time.mul(0.23), 0))
        .div(5.3)
    ).r;
    const density = whitecap.add(grains.sub(0.5).mul(0.46));
    const offshore = smoothstep(0.055, 0.22, density)
      .mul(smoothstep(0.025, 0.085, whitecap))
      .mul(smoothstep(0.5, 2, bedMetres));
    // Sub-unit gains after thresholding, so a faint crest keeps its shape.
    const bank = shoreField.mul(max(u.shoreFoam, 1));
    const sea = offshore.mul(max(u.openWaterFoam, 1));
    const field = max(
      bank.mul(min(u.shoreFoam, 1)),
      sea.mul(min(u.openWaterFoam, 1))
    );
    // Thinner, quieter wash as the added swell runs back down the bank.
    const addedSwell = max(u.shoreWaveHeight.sub(waveAmplitude), 0).div(
      max(u.shoreWaveHeight, 1e-3)
    );
    const retreat = cos(swashPhase(waveFrame(xz)))
      .mul(0.5)
      .add(0.5)
      .mul(addedSwell);
    const opacity = mix(
      float(0.53),
      float(0.86),
      max(whitecap.mul(min(u.openWaterFoam, 1)), shore)
    ).mul(float(1).sub(retreat.mul(0.13)));
    const shape = max(
      softstep(u.foamEdge, bank, 0.08).mul(min(u.shoreFoam, 1)),
      smoothstep(0, u.foamEdge.mul(1.6), sea).mul(min(u.openWaterFoam, 1))
    )
      .mul(u.foamStrength)
      .min(1)
      .mul(opacity);
    const core = softstep(u.foamEdge.add(u.foamCore), field, 0.08);
    // Foam is a Lambert surface like the ground beside it (T-467, T-450 final validator fix: over the sun's intensity).
    const light = u.ambient
      .add(u.sunColour.mul(max(dot(normal, u.sunDirection), 0)))
      .div(u.sunIntensity);
    const lit = mix(vec3(0.6, 0.7, 0.74), vec3(0.96, 0.97, 0.98), core)
      .mul(mix(light, vec3(dot(light, vec3(0.2126, 0.7152, 0.0722))), 0.55))
      .mul(u.foamBrightness);

    return {
      colour: lit.div(max(max(lit.x, max(lit.y, lit.z)).div(0.95), 1)),
      shape
    };
  };

  /**
   * The water and acid colour node (T-517): keeps the Classic scrolled surface texture, opacity and shore transition
   * (`classic.premultiplied`, `classic.coverage`), adding only a subtle ±8 % wave-normal slope shade (hue unchanged)
   * and a tightly capped sun glint (off on murky swamp water).
   */
  const colour = (classic: LiquidClassicNodes) =>
    Fn(() => {
      const xz = positionWorld.xz;
      const { normal, roughness, whitecap } = surfaceAt(xz);
      const shade = slopeShadeOf(normal, u.sunDirection, u.waveSlopeShade);
      // T-517 Part H: the original's haze pass at this point (never held by the Modern fog, which leaves the surface).
      const own = classic.ownHaze(xz);
      // T-517 Part G: the Classic surface as the Modern curve and grade will show it as Classic does.
      const surface = classicSurfaceThroughOutput(
        own.premultiplied,
        own.coverage
      );
      let outRgb: Node<'vec3'> = surface.mul(shade);

      if (!murky) {
        const toEye = normalize(cameraPosition.sub(positionWorld));
        const nDotV = max(dot(normal, toEye), 0);
        const fresnel = float(0.02).add(
          float(0.98).mul(pow(nDotV.oneMinus(), 5))
        );
        const half = normalize(u.sunDirection.add(toEye));
        const sunRoughness = max(roughness, u.waveGlintRoughness);
        const alpha = sunRoughness.mul(sunRoughness);
        const a2 = alpha.mul(alpha);
        const nDotH = max(dot(normal, half), 0);
        const nDotL = max(dot(normal, u.sunDirection), 0);
        const lobe = a2.div(
          nDotH.mul(nDotH).mul(a2.sub(1)).add(1).pow(2).mul(Math.PI)
        );
        const kVis = alpha.mul(0.5);
        const visibility = float(1).div(
          nDotL
            .mul(kVis.oneMinus())
            .add(kVis)
            .mul(nDotV.mul(kVis.oneMinus()).add(kVis))
            .mul(4)
            .max(1e-3)
        );
        const sunTint = u.sunColour.div(u.sunIntensity);
        const spec = lobe.mul(visibility).mul(nDotL).mul(fresnel);
        const glint = sunTint
          .mul(min(spec.mul(0.25), 1))
          .mul(u.waveGlint)
          .mul(own.haze.oneMinus())
          .mul(own.coverage);

        outRgb = outRgb.add(glint);
      }

      let outCoverage: Node<'float'> = own.coverage;

      if (foamOn) {
        // T-482 foam over the surface, fogged by the original's haze (T-517 Part H: only while `liquids.foam` is on).
        const foam = foamAt(xz, normal, whitecap, pattern);
        const foamColour = mix(foam.colour, classic.fogLinear, own.haze);

        outRgb = outRgb
          .mul(foam.shape.oneMinus())
          .add(foamColour.mul(foam.shape));
        outCoverage = own.coverage.mul(foam.shape.oneMinus()).add(foam.shape);
      }

      return mix(
        vec4(surface, own.coverage),
        vec4(outRgb, outCoverage),
        classic.eyeAbove
      );
    })();

  if (position === undefined) return { colour };

  return fineGrid ? { colour, geometry: grid, position } : { colour, position };
};

/** The length of a 2-vector node. */
const length2 = (v: Node<'vec2'>) => length(v);

/**
 * Lava (world_4; T-517): keeps the original scrolled `lavapool` surface texture, opacity and shore transition
 * (`classic.premultiplied`, `classic.coverage`), adding a slow viscous swell (~quarter of water wave height) with
 * subtle slope shading (no sun glint) and MRT emissive glow derived from the bright texels of `classic.surface`.
 */
// spec: docs/modern-rendering/water.md#acid-and-lava-as-built-t-461
const lavaHook = (
  context: SurfaceContext,
  bedUv: (x: Node<'float'>, z: Node<'float'>) => Node<'vec2'>,
  waveFrame: (xz: Node<'vec2'>) => Node<'vec2'>
): LiquidHook => {
  const { bed, plan, u } = context;

  /** Slow viscous vertex swell, depth-faded to 0 at the shoreline (Medium and up). */
  const position =
    plan.fft === null
      ? undefined
      : (classic: LiquidClassicNodes) => {
          const p = waveFrame(vec2(positionLocal.x, positionLocal.z));
          const metres = texture(bed, bedUv(positionLocal.x, positionLocal.z))
            .level(float(0))
            .r.max(0);
          const fade = smoothstep(0, 2, metres);
          let height: Node<'float'> = float(0);

          for (const [angle, wavelength, amplitude, speed] of LAVA_SWELL) {
            const k = (2 * Math.PI) / wavelength;
            const dir = vec2(Math.cos(angle), Math.sin(angle));
            const phase = dot(dir, p).mul(k).sub(u.time.mul(speed));

            height = height.add(sin(phase).mul(amplitude));
          }

          return classic.position.add(
            vec3(0, height.mul(u.lavaWaveScale).mul(u.heightScale).mul(fade), 0)
          );
        };

  /** Analytic normal of the slow viscous swell at a scene xz. */
  const swellNormalAt = (xz: Node<'vec2'>) => {
    const p = waveFrame(xz);
    let slope: Node<'vec2'> = vec2(0, 0);

    for (const [angle, wavelength, amplitude, speed] of LAVA_SWELL) {
      const k = (2 * Math.PI) / wavelength;
      const dir = vec2(Math.cos(angle), Math.sin(angle));
      const phase = dot(dir, p).mul(k).sub(u.time.mul(speed));

      slope = slope.add(dir.mul(cos(phase).mul(amplitude * k)));
    }

    const scaled = rotate(slope, u.windCos, u.windSin)
      .mul(u.lavaWaveScale)
      .mul(u.heightScale.clamp(0, 1));

    return normalize(vec3(scaled.x.negate(), 1, scaled.y.negate()));
  };

  /** Original `lavapool` surface with subtle swell slope shading and no sun glint. */
  const colour = (classic: LiquidClassicNodes) =>
    Fn(() => {
      const normal = swellNormalAt(positionWorld.xz);
      const shade = slopeShadeOf(normal, u.sunDirection, u.waveSlopeShade);
      // T-517 Part H: the original's haze pass at this point (never held by the Modern fog, which leaves the surface).
      const own = classic.ownHaze(positionWorld.xz);
      // T-517 Part G: the Classic surface as the Modern curve and grade will show it as Classic does.
      const surface = classicSurfaceThroughOutput(
        own.premultiplied,
        own.coverage
      );

      return mix(
        vec4(surface, own.coverage),
        vec4(surface.mul(shade), own.coverage),
        classic.eyeAbove
      );
    })();

  /** Emissive glow derived directly from the bright orange-yellow texels of the original `lavapool` texture. */
  const emissive = (classic: LiquidClassicNodes) =>
    Fn(() => {
      const luma = dot(classic.surface, vec3(0.2126, 0.7152, 0.0722));
      const hot = smoothstep(0.35, 0.75, luma);

      return classic.surface
        .mul(hot)
        .mul(u.lavaGlow)
        .mul(classic.ownHaze(positionWorld.xz).haze.oneMinus())
        .mul(classic.coverage);
    })();

  return position === undefined
    ? { colour, emissive }
    : { colour, emissive, position };
};
