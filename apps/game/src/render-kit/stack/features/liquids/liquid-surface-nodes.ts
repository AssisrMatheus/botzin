// The Modern liquid surface's shader (T-461, water.md sections 6, 8, 9 and "Foam"; "Future required features":
// caustics): a forward hook on the Classic water material that replaces its colour and, from Medium, its vertex height.
// Water and acid share one model (normals from the FFT cascades or Low's analytic trains, ripples, refraction of the
// scene behind with depth absorption and in-water scatter, caustics on the bed seen through it, Schlick Fresnel with the
// reflection hook, a GGX sun glint, the cartoon two-tone foam, the Classic haze, the shore fade); lava is its own: slow
// crust plates over molten cracks with an emissive output and no sky reflection. Built once per surface and level;
// every per-frame value is a uniform.
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
import {
  abs,
  cameraFar,
  cameraNear,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  floor,
  Fn,
  fract,
  fwidth,
  If,
  int,
  ivec2,
  length,
  max,
  min,
  mix,
  normalize,
  perspectiveDepthToViewZ,
  positionLocal,
  positionView,
  positionWorld,
  pow,
  reflect,
  refract,
  screenUV,
  sin,
  smoothstep,
  sqrt,
  sRGBTransferEOTF,
  sRGBTransferOETF,
  tanh,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
  viewportSharedTexture
} from 'three/tsl';
import {
  type DataTexture,
  type Node,
  type StorageTexture,
  type TextureNode,
  Vector3
} from 'three/webgpu';

import type { LiquidReflection } from '../../../world/liquid-reflection.ts';
import type {
  LiquidClassicNodes,
  LiquidHook,
  LiquidSurface
} from '../../../world/liquid-surface.ts';
import type { RippleField, WaveCascades } from './liquid-compute.ts';
import type { LiquidPlan } from './liquid-params.ts';

import { FLUID_SPACE_OFFSET } from '../../../world/world-environment.ts';
import { RIPPLE_TEXEL } from './liquid-compute.ts';
import { WATER_IOR } from './water-reference.ts';

/** The uniforms every surface of a built level reads, written once a frame from the `liquids` tuning and the sun. */
export const createLiquidUniforms = () => ({
  absorption: uniform(new Vector3(0.45, 0.14, 0.08)),
  acidAbsorption: uniform(0.6),
  acidGlow: uniform(0.15),
  acidTint: uniform(new Vector3(0.36, 0.85, 0.16)),
  acidViscosity: uniform(0.45),
  ambient: uniform(new Vector3(0.3, 0.32, 0.35)),
  causticDepth: uniform(6),
  causticStrength: uniform(0.8),
  foamBrightness: uniform(1.6),
  foamCore: uniform(0.15),
  foamEdge: uniform(0.5),
  foamScale: uniform(6),
  foamShallowDepth: uniform(0.8),
  foamShoreBand: uniform(4),
  foamShoreSpacing: uniform(0.6),
  foamStrandWidth: uniform(1.55),
  foamStrength: uniform(1),
  heightScale: uniform(1),
  lavaCrack: uniform(0.2),
  lavaFlow: uniform(0.25),
  lavaGlow: uniform(1.6),
  lavaScale: uniform(9),
  lowSlope: uniform(0.06),
  openWaterFoam: uniform(0),
  phaseG: uniform(0.5),
  refractionScale: uniform(0.005),
  roughnessBase: uniform(0.02),
  scatter: uniform(new Vector3(0.11, 0.35, 0.32)),
  shoreFade: uniform(0.5),
  shoreFoam: uniform(1),
  shoreWaveHeight: uniform(0.3),
  /** The sky the water reflects without a reflection hook (Reflection quality `classic`). */
  sky: uniform(new Vector3(0.5, 0.6, 0.7)),
  /** The sun's colour times its intensity, linear. */
  sunColour: uniform(new Vector3(1, 1, 1)),
  /** Toward the sun, scene axes. */
  sunDirection: uniform(new Vector3(0.3, 0.8, 0.2)),
  sunIntensity: uniform(1),
  time: uniform(0),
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
  /** The pre-pass depth (`prePassDepth`) when the frame builds one: the thickness and the refraction's rejection. */
  readonly depth: TextureNode | undefined;
  /** The per-surface flow drift, metres (the wave frame and the lava crust move with it). */
  readonly drift: ReturnType<typeof uniform<'vec2'>>;
  /** The baked foam pattern. */
  readonly pattern: StorageTexture;
  readonly plan: LiquidPlan;
  readonly ripples: RippleField | undefined;
  readonly u: LiquidUniforms;
};

/** Rotates a 2-vector by the angle whose cosine and sine are given. */
const rotate = (v: Node<'vec2'>, c: Node<'float'>, s: Node<'float'>) =>
  vec2(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)));

/** The bed depth texture's texels a side (`liquids.ts` `BED_SIZE`). */
const BED_TEXELS = 512;

/** A step whose ramp is at least `minimum` wide (and a pixel at any distance): soft foam edges (owner, 2026-11-20). */
const softstep = (edge: Node<'float'>, x: Node<'float'>, minimum: number) => {
  const w = max(fwidth(x).mul(0.7), minimum);

  return smoothstep(edge.sub(w), edge.add(w), x);
};

/** Low's analytic wave trains: direction offset from the wind (radians), wavelength (m), share of the slope. */
const LOW_TRAINS = [
  [0, 7.1, 1],
  [0.45, 3.3, 0.7],
  [-0.7, 1.7, 0.5],
  [1.15, 0.9, 0.35]
] as const;

/** The Henyey-Greenstein phase (`pbr-hg`). */
const henyeyGreenstein = (mu: Node<'float'>, g: Node<'float'>) =>
  g
    .mul(g)
    .oneMinus()
    .div(
      pow(float(1).add(g.mul(g)).sub(g.mul(2).mul(mu)), 1.5).mul(4 * Math.PI)
    );

/** Builds the Modern hook of one surface (water and acid share the model; lava is its own). */
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
export const createSurfaceHook = (
  surface: LiquidSurface,
  context: SurfaceContext
): LiquidHook => {
  const { bed, cascades, depth, drift, pattern, plan, ripples, u } = context;
  const { region, surfaceY, waveAmplitude } = surface;
  const acid = surface.kind === 'acid';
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

  /** Directional bank swell phase, shared by vertex displacement and the retreating foam. */
  const swashPhase = (p: Node<'vec2'>) => p.x.mul(0.045).sub(u.time.mul(0.9));

  if (surface.kind === 'lava') return lavaHook(context, waveFrame);

  /** The vertex height of the two longest cascades times the depth fade (Decision 7; water.md section 6). */
  // spec: docs/modern-rendering/water.md#6-displacement-height-on-the-classic-grid-medium-a-camera-following-grid-high-ultra
  const position =
    cascades === undefined || plan.fft === null
      ? undefined
      : (classic: LiquidClassicNodes) => {
          const p = waveFrame(vec2(positionLocal.x, positionLocal.z));
          const metres = texture(bed, bedUv(positionLocal.x, positionLocal.z))
            .level(float(0))
            .r.max(0);
          let height: Node<'float'> = float(0);

          for (let c = 0; c < (plan.fft?.heightCascades ?? 0); c += 1) {
            const length = cascades.lengths[c] ?? 1;
            // The band's longest wavelength, L / 6.
            // tanh(10) already rounds to 1 in f32. Larger inputs can overflow Metal's fast tanh
            // and make the vertex position NaN over deep water (world_1 reaches 55).
            const fade = tanh(
              min(metres.mul((2 * 2 * Math.PI) / (length / 6)), 10)
            );

            height = height.add(
              texture(cascades.displacement, p.div(length))
                .level(float(0))
                .depth(int(c))
                .y.mul(fade)
            );
          }

          // Preserve authored swell. A calm block still needs a moving intersection on its shallow banks.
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

            height = height.add(swash);
          }

          return classic.position.add(
            vec3(
              0,
              height.mul(u.heightScale).mul(acid ? u.acidViscosity : 1),
              0
            )
          );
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

  /** The surface normal (scene axes), its roughness and the whitecap term at a scene xz. */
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
      let frame: Node<'vec2'> = vec2(0, 0);

      cascades.lengths.forEach((length, c) => {
        const at = p.div(length);
        // Texels per pixel: a cascade finer than the pixel fades out and its slope variance becomes roughness.
        const footprint = length2(fwidth(at)).mul(cascades.n);
        const keep = smoothstep(2, 0.5, footprint);
        const m = texture(cascades.slopes, at).depth(int(c));

        frame = frame.add(m.xy.mul(keep));
        lost = lost.add(m.z.add(m.w).mul(keep.oneMinus()));
        if (plan.foam !== 'none')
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

    return {
      normal: normalize(vec3(slope.x.negate(), 1, slope.y.negate())),
      roughness: clamp(
        u.roughnessBase.add(pow(lost.mul(0.5).add(1e-8), 0.25)),
        0.02,
        1
      ),
      whitecap: clamp(whitecap, 0, 1)
    };
  };

  /** The height Laplacian (1/m) of the caustic cascades at a scene xz, by central differences of their slopes. */
  const laplacianAt = (xz: Node<'vec2'>) => {
    let sum: Node<'float'> = float(0);

    if (cascades === undefined) return sum;

    const p = waveFrame(xz);

    cascades.lengths.forEach((length, c) => {
      if (length < 0.7 || length > 15) return;

      const at = p.div(length);
      const e = 1 / cascades.n;
      // The same footprint fade as the normals: a cascade whose texels are finer than a pixel would alias the gain
      // into per-pixel speckle, so its curvature fades out (the smoothed surface focuses nothing).
      const keep = smoothstep(2, 0.5, length2(fwidth(at)).mul(cascades.n));
      const dx = texture(cascades.slopes, at.add(vec2(e, 0)))
        .depth(int(c))
        .x.sub(texture(cascades.slopes, at.sub(vec2(e, 0))).depth(int(c)).x);
      const dz = texture(cascades.slopes, at.add(vec2(0, e)))
        .depth(int(c))
        .y.sub(texture(cascades.slopes, at.sub(vec2(0, e))).depth(int(c)).y);

      sum = sum.add(
        dx
          .add(dz)
          .div(2 * e * length)
          .mul(keep)
      );
    });

    return sum;
  };

  /** The water and acid colour node over the Classic nodes and the reflection hook. */
  const colour = (
    classic: LiquidClassicNodes,
    reflection: LiquidReflection | undefined
  ) =>
    Fn(() => {
      const xz = positionWorld.xz;
      const { normal, roughness, whitecap } = surfaceAt(xz);
      const toEye = normalize(cameraPosition.sub(positionWorld));
      const nDotV = max(dot(normal, toEye), 0);
      const f0 = reflection?.fresnelF0 ?? float(0.02);
      const fresnel = f0.add(f0.oneMinus().mul(pow(nDotV.oneMinus(), 5)));
      const mirrored = reflect(toEye.negate(), normal);
      // A ray the waves send below the horizon reads the sky just above it.
      const reflected = vec3(mirrored.x, abs(mirrored.y), mirrored.z);

      const sky =
        reflection === undefined
          ? u.sky
          : reflection.radiance(normalize(reflected), roughness);
      // The sun glint: GGX with Smith-Schlick visibility (water.md section 8); the lobe never sharper than 0.08.
      const half = normalize(u.sunDirection.add(toEye));
      // GarrettGunnell/Water FFTWater.shader: accumulated crest foam broadens the specular lobe.
      const sunRoughness = mix(
        roughness,
        max(roughness, 0.45),
        whitecap.mul(u.openWaterFoam).mul(u.foamStrength).min(1)
      ).max(0.08);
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
      const glint = u.sunColour.mul(
        lobe.mul(visibility).mul(nDotL).mul(fresnel).min(40)
      );

      if (!plan.refraction) {
        // Low: the Classic colour with the animated normal's reflection and glint over it, at the Classic coverage.
        const added = sky
          .mul(fresnel)
          .add(glint)
          .mul(classic.haze.oneMinus())
          .mul(classic.coverage);
        const emissive = acid ? u.acidTint.mul(u.acidGlow.mul(0.2)) : vec3(0);

        return mix(
          vec4(classic.premultiplied, classic.coverage),
          vec4(
            classic.premultiplied
              .add(added)
              .add(emissive.mul(classic.coverage)),
            classic.coverage
          ),
          classic.eyeAbove
        );
      }

      // The water's thickness along the view ray: the pre-pass depth behind it, or the bed's metric depth.
      const viewZ = positionView.z.negate();
      const rayScale = length(positionView).div(max(viewZ, 1e-4));
      /** The scene's view-space depth at a screen uv, from the pre-pass. */
      const sceneZ = (at: Node<'vec2'>) =>
        depth === undefined
          ? float(0)
          : perspectiveDepthToViewZ(
              depth.sample(at).r,
              cameraNear,
              cameraFar
            ).negate();
      const bedMetres = texture(bed, bedUv(xz.x, xz.y))
        .r.add(positionWorld.y.sub(surfaceY))
        .max(0);
      /** The water's thickness along the view ray behind a screen uv: the scene depth, else the bed's. */
      const thicknessAt = (at: Node<'vec2'>) =>
        depth === undefined
          ? bedMetres.div(max(toEye.y, 0.08))
          : max(sceneZ(at).sub(viewZ), 0).mul(rayScale);
      const t0 = thicknessAt(screenUV);
      const offset = normal.xz.mul(u.refractionScale).mul(min(t0, 50));
      const shifted = screenUV.add(offset);
      // Depth rejection (three-ex-backdrop): a sample in front of the water keeps the unrefracted uv.
      const refracted =
        depth === undefined
          ? shifted
          : sceneZ(shifted).lessThan(viewZ).select(screenUV, shifted);
      const thickness = thicknessAt(refracted);
      let behind: Node<'vec3'> = viewportSharedTexture(refracted).rgb;

      if (plan.caustics) {
        // Caustics on the bed seen through the water: the bed point along the ray, the surface point its sunlight
        // crossed (refracted, `WATER_IOR`), and the area-ratio gain of the waves' curvature there (`causticGain`).
        const bedDepth = toEye.y.mul(thickness).max(0);
        const bedXz = xz.sub(toEye.xz.mul(thickness));
        const sunDown = refract(
          u.sunDirection.negate(),
          vec3(0, 1, 0),
          1 / WATER_IOR
        );
        const lit = bedXz.add(
          sunDown.xz.mul(bedDepth).div(min(sunDown.y, -0.05))
        );
        const a = bedDepth.mul(1 - 1 / WATER_IOR);
        const gain = float(1).div(
          max(abs(laplacianAt(lit).mul(a).add(1)), 0.25)
        );
        const fade = smoothstep(0, 0.4, bedDepth)
          .mul(exp(bedDepth.div(u.causticDepth).negate()))
          .mul(max(u.sunDirection.y, 0))
          .mul(u.causticStrength);

        behind = behind.mul(gain.sub(1).mul(fade).add(1));
      }

      const absorption = acid
        ? vec3(1.05, 1.05, 1.05).sub(u.acidTint).mul(u.acidAbsorption)
        : u.absorption;
      const transmittance = exp(absorption.mul(thickness).negate());
      const mu = dot(u.sunDirection, toEye).negate();
      const transmission = float(0.98).sub(pow(nDotV.oneMinus(), 5).mul(0.98));
      const scatterColour = acid ? u.acidTint.mul(0.5) : u.scatter;
      const scatter = transmittance
        .oneMinus()
        .mul(scatterColour)
        .mul(
          u.sunColour
            .mul(transmission)
            .mul(henyeyGreenstein(mu, u.phaseG))
            .add(u.ambient)
        );
      let surfaceColour: Node<'vec3'> = behind
        .mul(transmittance)
        .add(scatter)
        .mul(fresnel.oneMinus())
        .add(sky.mul(fresnel))
        .add(glint);

      // The foam's colour and coverage, composited after the shore fade-in (below); none: no coverage.
      let foamColour: Node<'vec3'> = vec3(0, 0, 0);
      let foamShape: Node<'float'> = float(0);

      if (plan.foam !== 'none') {
        // The cartoon two-tone foam (owner 2026-11-10; water.md "Foam look and pattern").
        const at = waveFrame(xz).div(u.foamScale);
        const fields =
          plan.foam === 'layers'
            ? max(
                texture(pattern, at),
                texture(pattern, at.mul(0.62).add(0.37))
              )
            : texture(pattern, at);
        // The horizontal distance from the waterline, from the bed's depth and its slope (central differences of the
        // bed depth texture, two of its texels apart and at least 1 m): on a shallow flat the depth stays small for tens
        // of metres, so the depth alone drew a band that wide (owner, 2026-11-20). The shore foam fades out over
        // `foamShoreBand` metres of it.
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
        // The terrain LOD and interpolated bed can disagree inside a mesh triangle. Use the
        // visible, unrefracted gap as well, so a clipped depth never paints that triangle solid.
        const waterDepth = max(bedMetres, toEye.y.mul(t0));
        const fromShore = bedMetres.div(slope);
        // Larger authored waves break farther out and in deeper water.
        const surfReach = u.foamShoreBand.mul(
          1 + waveAmplitude * waveAmplitude
        );
        const breakerDepth = u.foamShallowDepth.mul(
          1 + 2.5 * waveAmplitude * waveAmplitude
        );
        const shore = smoothstep(0, surfReach, fromShore)
          .oneMinus()
          .mul(smoothstep(0, max(breakerDepth, 1e-3), waterDepth).oneMinus())
          .mul(u.foamShallowDepth.greaterThan(0).select(1, 0));

        // Bend the crest slightly along the bank. Project the baked cell walls into along-bank
        // and across-bank coordinates. Blending both projections keeps coves free of UV seams.
        const meander = texture(pattern, at.mul(0.37)).a;
        const across = fromShore.div(surfReach);
        const wash = across.sub(meander.mul(0.1).add(0.035));
        const along = xz.div(u.foamScale).mul(0.42);
        const cross = wash
          .mul(0.92)
          .add(meander.mul(0.12))
          .add(u.time.mul(0.035));
        const warpedCells = mix(
          texture(pattern, vec2(along.y, cross)).a,
          texture(pattern, vec2(along.x, cross)).a,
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
        const impact = texture(pattern, xz.div(13).add(u.time.mul(0.013))).r;
        const impactCoverage = mix(
          float(1),
          smoothstep(0.42, 0.62, impact),
          Math.min(1, Math.max(0, (waveAmplitude - 0.5) * 2))
        );
        const shoreField = max(lip, max(lace, wisp))
          .add(fields.g.mul(0.45))
          .mul(shore)
          .mul(impactCoverage);
        // GodotOceanWaves and GarrettGunnell/Water accumulate compressed wave area in the FFT.
        // The history itself gives the patch its silhouette and fades after the crest unfolds.
        const grains = texture(
          pattern,
          waveFrame(xz)
            .sub(vec2(u.time.mul(0.23), 0))
            .div(5.3)
        ).r;
        const density = whitecap.add(grains.sub(0.5).mul(0.46));
        const offshore = smoothstep(0.055, 0.22, density)
          .mul(smoothstep(0.025, 0.085, whitecap))
          .mul(smoothstep(0.5, 2, bedMetres));
        // Apply sub-unit gains after thresholding, so a faint crest retains its shape.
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
        // T-467: foam is a Lambert surface like the ground beside it: the sun's irradiance times N.L plus the ambient. T-450
        // final validator fix: over the sun's own intensity, not over pi. The real-time sun's intensity is pi (a white
        // Lambert surface then shows the mission's colour), the baked model's is 1, so the T-467 `/ pi` left the foam at a
        // third of a white surface under the baked model: grey, and within a few levels of the sand it covers (shore foam
        // 0 % at medium to ultra). `foamBrightness` is its energy over a white surface (sea foam's bubbles scatter more
        // than a matte white), capped by its largest channel at 0.95 so it reads near white in the sun and never clips;
        // in shade the ambient term keeps it visible.
        const light = u.ambient
          .add(u.sunColour.mul(max(dot(normal, u.sunDirection), 0)))
          .div(u.sunIntensity);
        const lit = mix(vec3(0.6, 0.7, 0.74), vec3(0.96, 0.97, 0.98), core)
          .mul(mix(light, vec3(dot(light, vec3(0.2126, 0.7152, 0.0722))), 0.55))
          .mul(u.foamBrightness);

        foamColour = lit.div(max(max(lit.x, max(lit.y, lit.z)).div(0.95), 1));
        foamShape = shape;
      }

      if (acid)
        surfaceColour = surfaceColour.add(
          u.acidTint.mul(u.acidGlow).mul(transmittance.oneMinus().x.mul(0.5))
        );

      const fogged = mix(surfaceColour, classic.fogLinear, classic.haze);
      const plain = viewportSharedTexture(screenUV).rgb;
      const surface = mix(
        plain,
        fogged,
        clamp(thickness.div(u.shoreFade), 0, 1)
      );
      // T-450 final validator fix: the foam goes on after the surface's shore fade-in. Mixed in before it, the foam at the
      // waterline, where the shore foam is, faded out with the water to the plain bed: shore foam 0 %. It keeps a fade of
      // its own over a tenth of the water's, so it still meets the shore without a hard line.
      const out = mix(
        surface,
        mix(foamColour, classic.fogLinear, classic.haze),
        foamShape.mul(
          clamp(thickness.div(u.shoreFade.mul(0.1).max(1e-3)), 0, 1)
        )
      );

      return mix(
        vec4(classic.premultiplied, classic.coverage),
        vec4(out, 1),
        classic.eyeAbove
      );
    })();

  return position === undefined ? { colour } : { colour, position };
};

/** The length of a 2-vector node. */
const length2 = (v: Node<'vec2'>) => length(v);

/** A plate cell's point in [0, 1)² (the sin-dot hash; the lava's cell indices stay small enough for f32). */
const cellHash = (cell: Node<'vec2'>) =>
  fract(
    sin(vec2(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)))).mul(
      43758.5453
    )
  );

/**
 * The lava's crust plates: a Voronoi field in plate units (one plate a unit), the distance to the nearest plate edge
 * (Quilez's border distance: the nearest cell point, then each neighbour's bisector) in `x` and the plate's own hash in
 * `y`. Mutable variables and branches, as a WGSL function: a chain of `select` nodes picked the nearest point wrongly
 * on the GPU (wedge-shaped plates and solid crack areas, T-450 final validator), where the same sums on the CPU did not.
 */
const plateField = Fn(([p]: [Node<'vec2'>]) => {
  const cell = floor(p).toVar();
  const local = fract(p).toVar();
  const best = float(8).toVar();
  const nearest = vec2(0, 0).toVar();
  const nearestCell = vec2(0, 0).toVar();

  for (let j = -1; j <= 1; j += 1) {
    for (let i = -1; i <= 1; i += 1) {
      const offset = vec2(i, j);
      const toPoint = offset
        .add(cellHash(cell.add(offset)))
        .sub(local)
        .toVar();
      const distance = dot(toPoint, toPoint);

      If(distance.lessThan(best), () => {
        best.assign(distance);
        nearest.assign(toPoint);
        nearestCell.assign(offset);
      });
    }
  }

  const edge = float(8).toVar();

  for (let j = -1; j <= 1; j += 1) {
    for (let i = -1; i <= 1; i += 1) {
      const offset = nearestCell.add(vec2(i, j));
      const toPoint = offset.add(cellHash(cell.add(offset))).sub(local);
      const between = toPoint.sub(nearest).toVar();
      const apart = dot(between, between);

      // The nearest point itself has no bisector (a zero vector does not normalize).
      If(apart.greaterThan(1e-6), () => {
        edge.assign(
          min(
            edge,
            dot(nearest.add(toPoint).mul(0.5), between.div(sqrt(apart)))
          )
        );
      });
    }
  }

  return vec2(edge, cellHash(cell.add(nearestCell)).x);
});

/**
 * Lava (world_4): slow crust plates over molten cracks from the baked cell pattern, drifting along the wind, the Classic
 * colour as the melt, the cracks an emissive output (bloom and the local lights read the MRT `emissive`); no sky reflection (T-459)
 * and no refraction (molten rock is opaque).
 */
// spec: docs/modern-rendering/water.md#acid-and-lava-as-built-t-461
const lavaHook = (
  context: SurfaceContext,
  waveFrame: (xz: Node<'vec2'>) => Node<'vec2'>
): LiquidHook => {
  const { u } = context;
  /**
   * The crust and crack fields at the fragment (T-450 final validator fix, owner: "dark crust plates separated by
   * glowing cracks: large irregular plates (several metres) with thin bright orange-yellow cracks, slow flow, no fine
   * mesh pattern at any distance"). The plates are a Voronoi field `lavaScale` metres a plate, its domain bent a little
   * so the edges wander, drifting `lavaFlow` metres a second; a crack is the band `lavaCrack` metres wide along the
   * plates' edges. It is filtered by its pixel footprint: where a crack is thinner than a pixel it fades to its mean
   * coverage (a Voronoi field of unit density has 2 units of edge per unit area), so a far lava field reads as a dim
   * even glow instead of a bright net. The baked foam pattern drew two overlaid wall networks, one at twice the other's
   * frequency: a net at every scale.
   */
  const fields = () => {
    const flowed = waveFrame(positionWorld.xz)
      .sub(vec2(u.time.mul(u.lavaFlow), 0))
      .div(u.lavaScale);
    // T-467 round 4 (owner, coordinator 2026-11-21: "a regular honeycomb"): a stronger two-octave warp makes the plates'
    // sizes and edges irregular, and a second, finer plate field splits about half the plates (by their own hash) into
    // smaller ones along thinner cracks, so the crust reads as broken rock of mixed sizes, not a regular net.
    const p = flowed
      .add(
        vec2(
          sin(flowed.y.mul(0.7).add(1.3)),
          sin(flowed.x.mul(0.6).add(4.1))
        ).mul(0.45)
      )
      .add(
        vec2(
          sin(flowed.y.mul(2.3).add(0.7)),
          sin(flowed.x.mul(2.1).add(2.9))
        ).mul(0.12)
      );
    const plate = plateField(p);
    const id = plate.y;
    const fine = plateField(p.mul(2.3).add(vec2(17.3, 5.1)));
    // A split plate takes the finer field's edges at 60 % of the crack's width (a finer crack, in plate units of the coarse
    // field: the fine field's distances are 2.3 times smaller).
    const split = smoothstep(0.45, 0.55, id);
    const edge = min(plate.x, mix(float(8), fine.x.div(2.3).div(0.6), split));
    const half = u.lavaCrack.div(u.lavaScale).mul(0.5);
    const footprint = fwidth(edge).max(1e-5);
    const sharp = float(1).sub(
      smoothstep(half.sub(footprint), half.add(footprint), edge)
    );
    const far = smoothstep(0.5, 2, footprint.div(half.max(1e-5)));
    // The far field's mean coverage, halved: at 2 units of edge per unit area the even glow of a distant field washed the
    // crust orange (T-467 round 4).
    const crack = mix(sharp, half.mul(2).min(1), far);
    // The crack's hot core: yellow at its middle, orange at its rim (the far field keeps the rim's orange).
    const core = float(1)
      .sub(smoothstep(0, half.max(1e-5), edge))
      .mul(far.oneMinus());
    const pulse = sin(u.time.mul(0.8).add(id.mul(2 * Math.PI)))
      .mul(0.15)
      .add(0.85);

    return { core, crack, id, pulse };
  };
  /** The cracks' molten colour: orange at the rim, yellow at the core (linear). */
  const molten = (core: Node<'float'>) =>
    mix(vec3(1, 0.22, 0.02), vec3(1, 0.62, 0.14), core);
  /** The crust: dark red-brown, each plate a little apart from its neighbours (linear). */
  const crustColour = (id: Node<'float'>) =>
    // T-467 round 4: near-black rock with a red-brown cast (was (0.05, 0.02, 0.012), which the exposure and the haze lifted
    // to orange), each plate apart from its neighbours by more.
    vec3(0.022, 0.008, 0.005).mul(id.mul(0.9).add(0.55));
  /**
   * Molten rock is opaque (T-461 look fix): the Classic coverage, six times over and clamped (three left the sand showing
   * through in wedges inside world_4's and the feature's pools, T-450 final validator), keeps the soft edge at
   * the shore and covers the rest. At the Classic coverage the lit ground under the block showed through the plates,
   * which read orange-tan instead of dark, and its texture's cracks drew grey lines across them.
   */
  // T-467 round 4: six times over still left world_4's lit sand under the block showing through at about half (the plates
  // read orange-tan with no crack or glow at all: (178, 102, 5) with the cracks, glow and fog off); 24 times over covers.
  const opacity = (classic: LiquidClassicNodes) =>
    classic.coverage.mul(24).clamp(0, 1);

  return {
    /** The lava's colour: dark crust plates over the melt, hazed as the Classic passes are, opaque inside. */
    colour: (classic) =>
      Fn(() => {
        const { core, crack, id } = fields();
        const surfaceColour = mix(crustColour(id), molten(core), crack);
        const covered = opacity(classic);

        // The Classic haze blends in the encoded domain, as the original's pass 6 does (`water.ts`): blended in linear
        // light, world_4's dense orange fog lifted the dark crust to orange (T-461 look fix). 0 under the Modern fog.
        // The declarations type the transfer functions as `Node`; their bodies are vec3 in, vec3 out (as `water.ts`).
        const encodedSurface = sRGBTransferOETF(surfaceColour) as Node<'vec3'>;
        const encodedFog = sRGBTransferOETF(classic.fogLinear) as Node<'vec3'>;
        const hazed = sRGBTransferEOTF(
          mix(encodedSurface, encodedFog, classic.haze)
        ) as Node<'vec3'>;

        return vec4(hazed.mul(covered), covered);
      })(),
    /** The molten cracks' glow (the MRT `emissive` attachment, bloom and the local lights). */
    emissive: (classic) =>
      Fn(() => {
        const { core, crack, pulse } = fields();

        // The crust is not emissive; only the cracks glow.
        return molten(core)
          .mul(crack)
          .mul(u.lavaGlow)
          .mul(pulse)
          .mul(classic.haze.oneMinus())
          .mul(opacity(classic));
      })()
  };
};
