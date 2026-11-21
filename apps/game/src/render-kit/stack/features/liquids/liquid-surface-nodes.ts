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
  fwidth,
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
  foamCore: uniform(0.15),
  foamEdge: uniform(0.5),
  foamScale: uniform(6),
  foamShallowDepth: uniform(0.8),
  foamShoreBand: uniform(4),
  foamShoreSpacing: uniform(0.6),
  foamStrength: uniform(1),
  heightScale: uniform(1),
  lavaCrust: uniform(0.55),
  lavaFlow: uniform(0.25),
  lavaGlow: uniform(2.5),
  lavaScale: uniform(40),
  lowSlope: uniform(0.06),
  phaseG: uniform(0.5),
  refractionScale: uniform(0.005),
  roughnessBase: uniform(0.02),
  scatter: uniform(new Vector3(0.11, 0.35, 0.32)),
  shoreFade: uniform(0.5),
  /** The sky the water reflects without a reflection hook (Reflection quality `classic`). */
  sky: uniform(new Vector3(0.5, 0.6, 0.7)),
  /** The sun's colour times its intensity, linear. */
  sunColour: uniform(new Vector3(1, 1, 1)),
  /** Toward the sun, scene axes. */
  sunDirection: uniform(new Vector3(0.3, 0.8, 0.2)),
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

/** An antialiased step: a one-pixel ramp around `edge`, at any distance (research/foam.md). */
const aastep = (edge: Node<'float'>, x: Node<'float'>) => {
  const w = max(fwidth(x).mul(0.7), 1e-4);

  return smoothstep(edge.sub(w), edge.add(w), x);
};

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
  const { region } = surface;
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
            const fade = tanh(metres.mul((2 * 2 * Math.PI) / (length / 6)));

            height = height.add(
              texture(cascades.displacement, p.div(length))
                .level(float(0))
                .depth(int(c))
                .y.mul(fade)
            );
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
      const alpha = max(roughness, 0.08).mul(max(roughness, 0.08));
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
      const bedMetres = texture(bed, bedUv(xz.x, xz.y)).r.max(0);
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
      // The water's vertical depth under this point: the ray's thickness times its sine, so the shore foam and its
      // bands keep their width in metres whatever the view angle (the ray is several times longer at a grazing view).
      const verticalDepth = toEye.y.mul(thickness).max(0);
      let behind: Node<'vec3'> = viewportSharedTexture(refracted).rgb;

      if (plan.caustics) {
        // Caustics on the bed seen through the water: the bed point along the ray, the surface point its sunlight
        // crossed (refracted, `WATER_IOR`), and the area-ratio gain of the waves' curvature there (`causticGain`).
        const bedDepth = verticalDepth;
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

      if (plan.foam !== 'none') {
        // The cartoon two-tone foam (owner 2026-11-10; water.md "Foam look and pattern").
        const at = xz.div(u.foamScale);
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
          texture(bed, bedUv(xz.x.add(dx), xz.y.add(dz))).r.max(0);
        const slope = max(
          length(
            vec2(
              bedAt(step, 0).sub(bedAt(-step, 0)),
              bedAt(0, step).sub(bedAt(0, -step))
            )
          ).div(2 * step),
          0.005
        );
        const fromShore = bedMetres.div(slope);
        // A shallow depth of 0 means no shore foam: `smoothstep` with equal edges is undefined in WGSL.
        const shore = pow(
          smoothstep(max(u.foamShallowDepth, 1e-3), 0, verticalDepth),
          2
        )
          .mul(smoothstep(max(u.foamShoreBand, 1e-3), 0, fromShore))
          .mul(u.foamShallowDepth.greaterThan(0).select(1, 0));
        const bands =
          plan.foam === 'layers'
            ? aastep(
                float(0.5),
                sin(
                  verticalDepth
                    .div(u.foamShoreSpacing)
                    .sub(u.time.mul(0.15))
                    .mul(2 * Math.PI)
                )
                  .mul(0.5)
                  .add(0.5)
              ).mul(shore)
            : float(0);
        const crest =
          plan.foam === 'layers'
            ? sqrt(whitecap)
                .mul(fields.r)
                .add(pow(whitecap, 1.5).mul(fields.g))
                .add(pow(whitecap, 4.5).mul(fields.b))
            : whitecap.mul(fields.g);
        // T-461 look fix: the shore term leans on the pattern's walls (holes in the cells) instead of a floor of 0.6, so
        // the shore foam is solid only at the waterline and a broken lace beyond it that thins out as the water deepens
        // (gone by about 0.3 m at the default shallow depth); the bands are cut by the pattern too. It drew a wide, solid
        // white band on the swamp's gentle shores (`validator-wave-b/swamp-bisect-sheet.png`).
        const field = crest
          .add(shore.mul(fields.g.mul(0.8).add(0.65)))
          .add(bands.mul(fields.r).mul(0.6));
        // Soft and see-through (owner, 2026-11-20: it read as a white net): 0.8 at the waterline and on full
        // whitecaps, 0.5 where they thin out, and the cell edges ramp over at least 0.08 of the field instead of a pixel.
        const opacity = mix(
          float(0.5),
          float(0.8),
          max(shore, whitecap.min(1))
        );
        const shape = softstep(u.foamEdge, field, 0.08)
          .mul(u.foamStrength)
          .min(1)
          .mul(opacity);
        const core = softstep(u.foamEdge.add(u.foamCore), field, 0.08);
        // T-467: foam is a Lambert surface like the ground beside it: the sun's irradiance (`u.sunColour` is the light's
        // colour times intensity pi) times N.L, over pi. It took the full sun through a hard step and no 1/pi, so it
        // drew about 3 times too bright, and 6 times the ground under swamp's 10-degree sun: a clipped white sheet once
        // the Modern look raised the sun (reference-frame.md "Look calibration"). The two tones stay the colours below.
        const light = u.ambient
          .add(u.sunColour.mul(max(dot(normal, u.sunDirection), 0)))
          .div(Math.PI);
        const foam = mix(
          vec3(0.6, 0.7, 0.74),
          vec3(0.96, 0.97, 0.98),
          core
        ).mul(light);

        surfaceColour = mix(surfaceColour, foam, shape);
      }

      if (acid)
        surfaceColour = surfaceColour.add(
          u.acidTint.mul(u.acidGlow).mul(transmittance.oneMinus().x.mul(0.5))
        );

      const fogged = mix(surfaceColour, classic.fogLinear, classic.haze);
      const plain = viewportSharedTexture(screenUV).rgb;
      const out = mix(plain, fogged, clamp(thickness.div(u.shoreFade), 0, 1));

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
  const { pattern, u } = context;
  /** The crust and crack fields at the fragment. */
  const fields = () => {
    // T-461 look fix: the pattern in world units (`lavaScale` metres a tile), so the plates read as plates at the
    // map's scale; at 8 m a tile world_4's lava read as a fine bright net.
    const p = waveFrame(positionWorld.xz)
      .div(u.lavaScale)
      .sub(vec2(u.time.mul(u.lavaFlow).div(u.lavaScale), 0));
    const a = texture(pattern, p);
    const b = texture(pattern, p.mul(0.62).add(vec2(0.31, 0.17)));
    const walls = max(a.r, b.g.mul(0.8));
    const crust = smoothstep(
      u.lavaCrust.sub(0.12),
      u.lavaCrust.add(0.12),
      walls.oneMinus()
    );
    const pulse = sin(u.time.mul(1.3).add(a.b.mul(2 * Math.PI)))
      .mul(0.15)
      .add(0.85);

    return { crust, pulse };
  };
  /**
   * The Classic surface textures as the melt, linear (T-461 look fix: without the Classic specular and environment
   * passes, whose white highlights glowed as blue-white specks once the cracks took the melt as their emissive).
   */
  const melt = (classic: LiquidClassicNodes) => classic.surface;
  /**
   * Molten rock is opaque (T-461 look fix): the Classic coverage, three times over and clamped, keeps the soft edge at
   * the shore and covers the rest. At the Classic coverage the lit ground under the block showed through the plates,
   * which read orange-tan instead of dark, and its texture's cracks drew grey lines across them.
   */
  const opacity = (classic: LiquidClassicNodes) =>
    classic.coverage.mul(3).clamp(0, 1);

  return {
    /** The lava's colour: dark crust plates over the melt, hazed as the Classic passes are, opaque inside. */
    colour: (classic) =>
      Fn(() => {
        const { crust } = fields();
        const molten = melt(classic);
        const surfaceColour = mix(molten, molten.mul(0.12), crust);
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
        const { crust, pulse } = fields();

        return melt(classic)
          .mul(crust.oneMinus())
          .mul(u.lavaGlow)
          .mul(pulse)
          .mul(classic.haze.oneMinus())
          .mul(opacity(classic));
      })()
  };
};
