// The Low and Medium cloud draws (T-460; clouds.md "Low", "Medium", sections 4, 6 to 8): one camera-centred upper
// hemisphere drawn after every opaque draw (so terrain and shapes cover it by depth and only sky pixels pay), lit by the
// baked cloud map, fogged by the fog bans' profile, blended over the Modern sky. Low reads the map once where the view
// ray meets the layer's curved shell (two two-phase taps at an explicit mip from the pixel's footprint); Medium marches
// `clouds.steps` steps through the slab with rounded bases and tops and a live three-tap sun march. The cloud shadow on
// the ground reads the same map (section 8) and is the node the `lighting` seam multiplies into the sun term. Every
// uniform is written by `clouds.ts` once per frame or on a lever change; nothing here allocates per frame.
// spec: docs/modern-rendering/clouds.md#low
import {
  Break,
  cameraPosition,
  float,
  Fn,
  If,
  int,
  log2,
  Loop,
  max,
  mix,
  positionWorld,
  select,
  smoothstep,
  sqrt,
  texture,
  uniform,
  vec3,
  vec4
} from 'three/tsl';
import {
  BackSide,
  Mesh,
  MeshBasicNodeMaterial,
  type Node,
  SphereGeometry,
  type StorageTexture,
  Vector2,
  Vector3
} from 'three/webgpu';

import { applyHorizonLayer, horizonWeight } from '../../horizon-layer.ts';
import {
  CIRRUS_LOD_BIAS,
  EARTH_RADIUS,
  MEDIUM_PROFILE_SHARE,
  SLAB_SHARE_MAX,
  SLAB_SHARE_POWER,
  SLAB_SHARE_START
} from './clouds-math.ts';

/** The clouds' render order: after the opaque list (the sky at -1000, the bans at -990), before water and particles. */
export const CLOUDS_RENDER_ORDER = -900;

/** The dome's radius: under the match camera's far plane (6,000 m) and beyond the 2 km map. */
export const DOME_RADIUS = 5000;

/** Creates the uniforms every cloud node reads; `clouds.ts` writes them. */
// spec: docs/modern-rendering/clouds.md#1-the-cloud-description
export const createCloudUniforms = () => ({
  ambDown: uniform(new Vector3()),
  ambientGain: uniform(0.9),
  ambSide: uniform(new Vector3()),
  ambUp: uniform(new Vector3()),
  base: uniform(1500),
  flash: uniform(0),
  g0: uniform(0.7),
  g1: uniform(-0.2),
  jumpA: uniform(new Vector2()),
  jumpB: uniform(new Vector2()),
  phaseMix: uniform(0.5),
  pixelAngle: uniform(0.001),
  /** The ground shadow's density band (`groundShadowBand`): its centre and its half-width. */
  shadowEdge: uniform(2),
  shadowFade: uniform(1),
  shadowSoftness: uniform(0.15),
  shadowStrength: uniform(0.55),
  sigma: uniform(0.01),
  skyAffect: uniform(1),
  steps: uniform(12),
  sunBase: uniform(new Vector3(1, 1, 1)),
  sunGain: uniform(1.4),
  sunTop: uniform(new Vector3(1, 1, 1)),
  texelMetres: uniform(8),
  thickness: uniform(600),
  tile: uniform(8192),
  toSun: uniform(new Vector3(0, 1, 0)),
  weightA: uniform(1),
  wind: uniform(new Vector2())
});

/** The cloud uniforms. */
export type CloudUniforms = ReturnType<typeof createCloudUniforms>;

/** Henyey-Greenstein normalised to 1 for isotropy, its base clamped for half precision (clouds-math.ts). */
const hg = (mu: Node<'float'>, g: Node<'float'>) =>
  float(1)
    .sub(g.mul(g))
    .div(float(1).add(g.mul(g)).sub(g.mul(mu).mul(2)).max(1e-4).pow(1.5));

/** The two-lobe phase (clouds-math.ts `dualLobe`). */
export const dualLobe = (
  mu: Node<'float'>,
  g0: Node<'float'>,
  g1: Node<'float'>,
  w: Node<'float'>
) => hg(mu, g0).mul(float(1).sub(w)).add(hg(mu, g1).mul(w));

/** Two octaves of sun scattering, a = b = c = 1/2 (clouds-math.ts `sunScatter`). */
export const sunScatter = (
  depth: Node<'float'>,
  mu: Node<'float'>,
  u: CloudUniforms
) =>
  dualLobe(mu, u.g0, u.g1, u.phaseMix)
    .mul(depth.min(64).negate().exp())
    .add(
      dualLobe(mu, u.g0.mul(0.5), u.g1.mul(0.5), u.phaseMix)
        .mul(depth.mul(-0.5).max(-32).exp())
        .mul(0.5)
    );

/** Distance along unit ray `d` from the camera to the shell at `height` (clouds-math.ts `rayShell`, factored). */
export const shellDistance = (
  d: Node<'vec3'>,
  height: Node<'float'>,
  eyeY: Node<'float'> = cameraPosition.y
) => {
  const r0 = eyeY.add(EARTH_RADIUS);
  const r1 = height.add(EARTH_RADIUS);
  const b = r0.mul(d.y);

  return b
    .negate()
    .add(
      sqrt(
        b
          .mul(b)
          .sub(r0.sub(r1).mul(r0.add(r1)))
          .max(0)
      )
    )
    .max(0);
};

/** The two-phase tap of the cloud map at a scene XZ point, at an explicit mip level. */
export const twoPhaseTap = (
  map: StorageTexture,
  xz: Node<'vec2'>,
  lod: Node<'float'>,
  u: CloudUniforms
) => {
  const at = xz.div(u.tile).add(u.wind);

  return texture(map, at.add(u.jumpA))
    .level(lod)
    .mul(u.weightA)
    .add(texture(map, at.add(u.jumpB)).level(lod).mul(float(1).sub(u.weightA)));
};

/** Lights one cloud sample (section 4): anchored sun by height, two scattering octaves, powder, ambient, flash. */
export const light = (
  sunDepth: Node<'float'>,
  viewDepth: Node<'float'>,
  f: Node<'float'>,
  ambientT: Node<'float'>,
  mu: Node<'float'>,
  u: CloudUniforms
) => {
  const powder = mix(
    float(1).sub(viewDepth.mul(-1.3).exp().mul(0.36)),
    float(1),
    mu.max(0)
  );
  const ambient = mix(
    u.ambSide.add(u.ambDown).mul(0.5),
    u.ambUp,
    smoothstep(0, 1, f)
  );

  // Shaded undersides (owner, 2026-11-20: the clouds read as flat white blobs lifting the sky): the base takes about
  // half the sky's light the top does (the cloud above it hides most of the sky), so the sun-lit tops in the sun's
  // colour stand over grey undersides.
  const occlusion = mix(float(0.5), float(1), smoothstep(0, 1, f));

  return mix(u.sunBase, u.sunTop, f)
    .mul(u.sunGain)
    .mul(sunScatter(sunDepth, mu, u))
    .mul(powder)
    .add(ambient.mul(u.ambientGain).mul(ambientT).mul(occlusion))
    .add(vec3(0.8, 0.85, 1).mul(u.flash).mul(ambientT));
};

/** `clouds-math.ts` `slabShare` on the GPU: the slab's expected column over Low's for a cover (T-517 Part I). */
// spec: docs/modern-rendering/clouds.md#one-coverage-at-every-level-t-517-part-i
export const slabShareNode = (cover: Node<'float'>) =>
  cover
    .sub(SLAB_SHARE_START)
    .div(1 - SLAB_SHARE_START)
    .saturate()
    .pow(SLAB_SHARE_POWER)
    .mul(SLAB_SHARE_MAX);

/** `clouds-math.ts` `mediumColumnHeight` on the GPU: Medium's column height share for a cover (T-517 Part K). */
// spec: docs/modern-rendering/clouds.md#one-coverage-at-every-level-t-517-part-i
export const mediumColumnHeightNode = (cover: Node<'float'>) =>
  slabShareNode(cover).div(MEDIUM_PROFILE_SHARE).min(1);

/** Low's colour and alpha along view direction `d` (clouds.md "Low", steps 2 to 8). */
// spec: docs/modern-rendering/clouds.md#low
const layerColour = (
  map: StorageTexture,
  d: Node<'vec3'>,
  u: CloudUniforms
) => {
  const t = shellDistance(d, u.base);
  const hit = cameraPosition.xz.add(d.xz.mul(t));
  const lod = log2(
    t.mul(u.pixelAngle).div(max(d.y, 0.05)).div(u.texelMetres).max(1e-4)
  ).max(0);
  const tap = twoPhaseTap(map, hit, lod, u);
  const cover = smoothstep(0.05, 0.6, tap.r);
  // T-517 Part I: the slab's expected density for this cover, so Low covers the sky as High and Ultra do.
  const density = cover.mul(slabShareNode(cover));
  const dv = u.sigma
    .mul(density)
    .mul(tap.g)
    .mul(u.thickness)
    .div(max(d.y, 0.08))
    .min(64);
  const alpha = float(1)
    .sub(dv.negate().exp())
    .mul(smoothstep(0, 0.03, d.y));
  const mu = d.dot(u.toSun);
  // f_low stands in for the height fraction (time-of-day-weather.md 2.1); B is scaled by it (2.2).
  const f = float(1).sub(tap.g).mul(float(1).sub(d.y).pow(2));
  const sunDepth = tap.b
    .mul(select(u.toSun.y.greaterThanEqual(0), float(1).sub(f), f))
    .mul(2);

  return vec4(light(sunDepth, dv, f, tap.a, mu, u), alpha);
};

/** Medium's colour and alpha: a jittered march through the slab (clouds.md "Medium", steps 1 to 5). */
// spec: docs/modern-rendering/clouds.md#medium
const marchColour = (
  map: StorageTexture,
  d: Node<'vec3'>,
  u: CloudUniforms
) => {
  const t0 = shellDistance(d, u.base).toConst();
  const t1 = shellDistance(d, u.base.add(u.thickness)).min(20_000).toConst();
  // T-460 fix: a grazing ray crosses the slab over kilometres, and `steps` samples there were hundreds of metres apart;
  // with no temporal resolve to average the per-pixel jitter, that drew as fine hatching on cloud edges and thin cloud
  // (world_4, Clouds medium, `validator-wave-b/w4var-clouds.png`). The step count now grows with the path so no step
  // exceeds `MEDIUM_MAX_STEP` metres, up to `MEDIUM_MAX_STEPS`; a steep ray keeps `steps`.
  const steps = t1
    .sub(t0)
    .div(MEDIUM_MAX_STEP)
    .ceil()
    .clamp(u.steps.toFloat(), float(MEDIUM_MAX_STEPS))
    .toConst();
  const ds = t1.sub(t0).max(1).div(steps).toConst();
  // T-450 final validator fix: no per-pixel jitter. Medium has no temporal resolve to average it, and interleaved
  // gradient noise is ordered, not random: through the frame's upscale it drew as fine horizontal hatching on thin
  // cloud (world_4, all-medium, `work/t-450/fix-b/w4-jitter-ab.png`). With every pixel's samples at the middle of their
  // steps the sample positions vary smoothly across the screen; the steps are short enough (`MEDIUM_MAX_STEP`) that no
  // contour shows.
  const jitter = float(0.5);
  const mu = d.dot(u.toSun).toConst();
  const lod = log2(
    t0.mul(u.pixelAngle).div(max(d.y, 0.05)).div(u.texelMetres).max(1e-4)
  )
    .max(0)
    .toConst();
  const lit = vec3(0).toVar();
  const transmittance = float(1).toVar();

  Loop({ end: int(steps), start: int(0), type: 'int' }, ({ i }) => {
    const t = t0.add(ds.mul(float(i).add(jitter)));
    const p = cameraPosition.add(d.mul(t));
    const tap = twoPhaseTap(map, p.xz, lod, u);
    const hf = p.y.sub(u.base).div(u.thickness);
    const cover = smoothstep(0.05, 0.6, tap.r);
    // T-517 Part K: the slab's expected column (Part I's `slabShare`) by squashing the column, not thinning the density
    // (clouds-math.ts `mediumDensity`): full density inside, the height falls to zero at the cloud's edge, so a thinned
    // sky loses whole small clouds and keeps rounded tops. Thinned density drew translucent flat-topped blocks.
    const height = mediumColumnHeightNode(cover);
    const squashed = hf.div(height.max(1e-4));
    const profile = smoothstep(0, 0.08, squashed).mul(
      float(1).sub(smoothstep(tap.g.mul(0.75), tap.g.max(1e-4), squashed))
    );
    const rho = cover.mul(profile).mul(height.greaterThan(0).select(1, 0));
    const sigmaS = u.sigma.mul(rho).max(1e-6);
    // The live sun march: three taps at 25, 75 and 175 m toward the sun, then the baked depth for the rest.
    const near = float(0).toVar();

    // Midpoint rule over 0-50, 50-100 and 100-250 m along the sun ray.
    for (const [metres, length] of [
      [25, 50],
      [75, 50],
      [175, 150]
    ] as const) {
      const q = p.add(u.toSun.mul(metres));
      const column = twoPhaseTap(map, q.xz, lod, u);
      const columnCover = smoothstep(0.05, 0.6, column.r);
      // T-517 Part K: the column's top squashed as the view march's (`mediumColumnHeight`), at full density.
      const inside = column.g
        .mul(mediumColumnHeightNode(columnCover))
        .mul(u.thickness)
        .add(u.base)
        .sub(q.y)
        .div(u.thickness.mul(0.05))
        .saturate();
      const below = q.y.greaterThanEqual(u.base).select(1, 0);

      near.addAssign(
        u.sigma.mul(columnCover).mul(inside).mul(below).mul(length)
      );
    }

    const sunDepth = near.add(tap.b.mul(float(1).sub(hf.saturate())));
    const source = light(
      sunDepth,
      u.sigma.mul(rho).mul(u.thickness),
      hf.saturate(),
      tap.a,
      mu,
      u
    );
    const stepT = sigmaS.mul(ds).negate().exp();

    lit.addAssign(
      transmittance
        .mul(source.mul(float(1).sub(stepT)))
        .mul(rho.greaterThan(1e-4).select(1, 0))
    );
    transmittance.mulAssign(select(rho.greaterThan(1e-4), stepT, float(1)));

    If(transmittance.lessThan(0.02), () => {
      Break();
    });
  });

  const horizon = smoothstep(0, 0.03, d.y);
  const alpha = float(1).sub(transmittance).mul(horizon);
  // Straight alpha: the accumulated light is premultiplied by the coverage, so divide it back out.
  const slab = lit.div(float(1).sub(transmittance).max(1e-4));
  // Cirrus (clouds.md "Medium", step 6): one tap of the map's R at three times the frequency on a thin shell 3 km
  // above the base, alpha 0.25 R, lit by the phase only, behind the slab.
  const cirrusDistance = shellDistance(d, u.base.add(CIRRUS_ABOVE)).toConst();
  const cirrusAt = cameraPosition.xz.add(d.xz.mul(cirrusDistance));
  // T-460 fix: the cirrus's own footprint (its shell's distance, three times the map's frequency); the slab's `lod + 1`
  // under-filtered it at grazing angles, which drew as white dashes on the sky.
  // T-517 Part K: plus `CIRRUS_LOD_BIAS`, a low-pass so what the thinning below keeps reads as wisps, not dashes.
  const cirrusLod = log2(
    cirrusDistance
      .mul(u.pixelAngle)
      .mul(3)
      .div(max(d.y, 0.05))
      .div(u.texelMetres)
      .max(1e-4)
  )
    .max(0)
    .add(CIRRUS_LOD_BIAS);
  const cirrusTap = texture(
    map,
    cirrusAt.div(u.tile).mul(3).add(u.wind.mul(1.5))
  )
    .level(cirrusLod)
    .r.toConst();
  // T-517 Part K: thinned as the slab is (clouds-math.ts `cirrusAlpha`); unthinned it drew a field of white specks over
  // the thinned slab (world_4, world_5, metalworld_2).
  const cirrusCover = smoothstep(0.1, 0.7, cirrusTap);
  const cirrusAlpha = cirrusCover
    .mul(slabShareNode(cirrusCover).div(SLAB_SHARE_MAX))
    .mul(0.25)
    .mul(horizon);
  const cirrus = mix(u.sunBase, u.sunTop, 1)
    .mul(u.sunGain)
    .mul(dualLobe(mu, u.g0, u.g1, u.phaseMix).mul(0.35))
    .add(u.ambUp.mul(u.ambientGain));
  const total = alpha.add(cirrusAlpha.mul(float(1).sub(alpha)));

  return vec4(
    slab
      .mul(alpha)
      .add(cirrus.mul(cirrusAlpha).mul(float(1).sub(alpha)))
      .div(total.max(1e-4)),
    total
  );
};

/** Medium's longest view step through the slab, metres (T-460 fix: no hatching on grazing rays without a temporal resolve). */
export const MEDIUM_MAX_STEP = 120;

/** Medium's most view steps on a grazing ray (the cost cap; a steep ray takes `clouds.steps`). */
export const MEDIUM_MAX_STEPS = 48;

/** The cirrus shell's height above the slab's base, metres (clouds.md "Medium": a second, high, thin layer). */
export const CIRRUS_ABOVE = 3000;

/** Builds the dome for a technique over the baked map; the caller adds it to the scene and moves it to the camera. */
// spec: docs/modern-rendering/clouds.md#7-the-draw-the-cloud-dome
export const createCloudDome = (
  map: StorageTexture,
  kind: 'layer' | 'layer-march',
  u: CloudUniforms,
  source?: (d: Node<'vec3'>) => Node<'vec4'>
) => {
  const colour = Fn(() => {
    const d = positionWorld.sub(cameraPosition).normalize().toConst();
    const out = vec4(0).toVar();

    If(d.y.greaterThan(0), () => {
      const cloud =
        source === undefined
          ? kind === 'layer'
            ? layerColour(map, d, u)
            : marchColour(map, d, u)
          : source(d);
      // T-517 Part I: the horizon layer (the original's fog bans in the mission's colour as Classic displays it), the
      // one profile the sky and the fog draw too. A cloud in the band fades out as well as taking its colour: the
      // original clips its cloud layers below the lower ban (`sky.ts` `cloudKeep`) and blends the bans over them, so
      // the painted box (iceland's mountains) shows through the band as Classic shows it, not a wall of cloud.
      // spec: docs/modern-rendering/fog.md#the-horizon-layer-t-517-part-i
      const fog = horizonWeight(d).mul(u.skyAffect).toConst();

      out.assign(
        vec4(applyHorizonLayer(cloud.rgb, fog), cloud.a.mul(float(1).sub(fog)))
      );
    });

    return out;
  })();
  const material = new MeshBasicNodeMaterial({
    depthTest: true,
    depthWrite: false,
    fog: false,
    side: BackSide,
    transparent: true
  });

  material.colorNode = colour.rgb;
  material.opacityNode = colour.a;
  material.name = `clouds: ${kind}`;

  const geometry = new SphereGeometry(
    DOME_RADIUS,
    32,
    16,
    0,
    Math.PI * 2,
    0,
    Math.PI / 2
  );
  const mesh = new Mesh(geometry, material);

  mesh.name = `clouds: ${kind}`;
  mesh.renderOrder = CLOUDS_RENDER_ORDER;
  mesh.frustumCulled = false;

  return {
    /** Frees the geometry and the material. */
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
    mesh
  };
};

/**
 * The cloud shadow at a world point on the ground (section 8): the column the sun ray crosses at mid-layer, read at a
 * coarse mip (about 32 m of blur), `mix( 1, exp( -sigma R G thickness / l.y ), strength )`, faded out with a low sun.
 */
// spec: docs/modern-rendering/clouds.md#8-cloud-shadows
export const cloudShadowNode = (
  map: StorageTexture,
  u: CloudUniforms,
  point: Node<'vec3'>
) => {
  const ly = u.toSun.y.max(0.05);
  const mid = u.base.add(u.thickness.mul(0.5));
  const at = point.xz
    .add(u.toSun.xz.mul(mid.sub(point.y).div(ly)))
    .div(u.tile)
    .add(u.wind);
  // T-467 (owner, 2026-11-21: "clouds should never put the whole map in shadow"; clouds.md "Ground cloud shadows"): a
  // light function, as shipped engines project cloud shadows (Unreal's light function and cloud shadow strength, HDRP's
  // cloud layer cookie). The mask is the sky's own cloud map at the sun-projected point, so the patches have the
  // clouds' shapes and drift with their wind; its band (`shadowEdge`, from `groundShadowBand`) leaves only the
  // authored share of the ground in shadow at any coverage, and `shadowStrength` caps what a patch takes from the sun.
  // A Beer transmittance through the layer went to 0 under any cloud at the maps' low suns and, at their coverages
  // (iceland 0.75, swamp 0.8), shaded the whole playfield: the bot's own shadow vanished (shadowed / lit 0.93).
  // T-450 final validator fix: each phase of the two-phase scroll is thresholded, then the masks are blended. Blending the
  // densities first averaged two phases into a narrower spread mid-cycle, so the band, read from one bake's spread
  // (`groundShadowBand`), shaded less than its share there.
  const lower = u.shadowEdge.sub(u.shadowSoftness);
  const upper = u.shadowEdge.add(u.shadowSoftness);
  const maskA = smoothstep(
    lower,
    upper,
    texture(map, at.add(u.jumpA)).level(float(2)).r
  );
  const maskB = smoothstep(
    lower,
    upper,
    texture(map, at.add(u.jumpB)).level(float(2)).r
  );
  const mask = mix(maskB, maskA, u.weightA);

  return float(1).sub(mask.mul(u.shadowStrength).mul(u.shadowFade));
};
