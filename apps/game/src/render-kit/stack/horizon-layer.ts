// The Modern fog's horizon layer (T-517 Part I): the far layer that paints the original's horizon gradient. The
// original's horizon is its fog bans: the mission's `fogColor`, whole at and below the lower ban and fading to the
// bans' alphas up the sky box (`Sky::render` `sky.cc:682-740`; `sky-state.ts` `skyBansInto` from the mission's
// `visibleDistance` and fog volumes). Under the Modern output that colour went through the grade and curve, and the
// Modern fog's own in-scatter took its place at the horizon, so the band and the lower sky changed hue per map
// (world_5's amber band read maroon). The layer draws that same profile analytically in the nodes that already draw
// the sky and the fog (the layer fog node, the cloud dome): the mission's colour as Classic displays it (through the
// mounted grade's inverse and the curve's, as the liquid surfaces do), weighted by the bans' alpha at the ray's height
// on the box. Geometry takes it by the original's own linear fog ramp, from the mission's `fogDistance` to its
// `visibleDistance` (`world-fog.ts`, `research/sky-water.md`), so the near gameplay fog (volume, shafts) stays Modern
// and a far ground point meets the sky just above it in one colour. No pass, no texture: a few
// ALU ops and, where the weight is above 0, one 3D tap. Uniforms are written on a change only (`sky.ts`).
// spec: docs/modern-rendering/fog.md#the-horizon-layer-t-517-part-i
import { float, Fn, If, max, mix, select, uniform, vec3 } from 'three/tsl';
import { Color, type Node, Vector3, Vector4 } from 'three/webgpu';

import { banFog } from './features/clouds/clouds-math.ts';
import { classicSurfaceThroughOutput } from './features/liquid-output.ts';
import { fogLookParams } from './sky-look.ts';

/** The bans' profile the layer reads, in sky box units (`sky-state.ts` `SkyBans`). */
export type HorizonBans = Readonly<{
  alphaLower: number;
  alphaUpper: number;
  lower: number;
  upper: number;
}>;

/**
 * The bans' alpha at height `h` on the sky box's side, with the band stretched by `falloff` above the lower ban (1 = the
 * original's): the profile `sky-state.ts` `skyBanMesh` builds and `clouds-math.ts` `banFog` reads, evaluated per ray.
 */
// spec: docs/modern-rendering/fog.md#the-horizon-layer-t-517-part-i
export const horizonBandAt = (
  h: number,
  bans: HorizonBans,
  sphereHeight: number,
  falloff = 1
) =>
  banFog(
    bans.lower + (h - bans.lower) / Math.max(falloff, 1e-3),
    bans,
    sphereHeight
  );

/**
 * The layer's share on geometry at `distance`: the original's linear fog factor from the mission's fog distance `start`
 * to its visible distance `end` (0 nearer than `start`, 1 at and past `end`).
 */
export const horizonFarShare = (distance: number, start: number, end: number) =>
  Math.min(1, Math.max(0, (distance - start) / Math.max(end - start, 1e-3)));

/**
 * The layer's shared uniforms. `colour` holds the sky's own fog colour object (`sky.ts` hands it in, so the inspector's
 * fog colour reaches it), `tint` the sky-to-fog tint of a lever-moved sun (1 at the mission's, `clouds.ts`), `bans`
 * `( lower, upper, alphaLower, alphaUpper )` and `box` `( half, sphereHeight )`; `strength` and `falloff` the `fog`
 * levers; `unfogged` whether the sky draws the layer itself. With no sky built `bans` is all 0, so the weight is 0 everywhere and the layer draws nothing.
 */
export const HORIZON_LAYER = {
  bans: uniform(new Vector4(0, 0, 0, 0)),
  box: uniform(new Vector3(1, 1, 0)),
  colour: uniform(new Color(0.64, 0.64, 0.64)),
  falloff: uniform(1).onFrameUpdate(() => fogLookParams.horizonFalloff),
  /** `( fogDistance, visibleDistance )` of the original's linear fog; out of reach until the Modern fog writes it. */
  ramp: uniform(new Vector3(1e9, 1e9 + 1, 0)),
  strength: uniform(1).onFrameUpdate(() => fogLookParams.horizonStrength),
  tint: uniform(new Vector3(1, 1, 1)),
  /**
   * 1 while no Modern fog node draws the layer (Volumetrics `classic`): the Modern sky then draws it itself
   * (`modern-sky.ts`); 0 while the Modern fog draws it over the sky (`features/fog.ts` writes it on a level change).
   */
  unfogged: uniform(1)
};

/**
 * Whether the Modern sky is on screen and draws the layer itself (`modern-sky.ts` writes it with the mesh's visibility).
 * While it is, the Classic bans are hidden: an opaque ban over the Modern sky replaced the sky's own colour with the hidden
 * painted box's texels and the fog colour, a hard polygonal band at the bans' edge (the seam on Modern sky with Classic fog).
 */
export const HORIZON_SKY = { drawn: false };

/** Last values written into {@link HORIZON_LAYER.bans} (NaN: none yet), so a frame writes only on a change. */
const written = new Float64Array([
  Number.NaN,
  Number.NaN,
  Number.NaN,
  Number.NaN,
  Number.NaN,
  Number.NaN
]);

/** Writes the bans and box the layer reads; a no-op when nothing changed (it runs each frame from `sky.ts`). */
// spec: docs/modern-rendering/fog.md#the-horizon-layer-t-517-part-i
export const setHorizonBans = (
  bans: HorizonBans,
  half: number,
  sphereHeight: number
) => {
  if (
    written[0] === bans.lower &&
    written[1] === bans.upper &&
    written[2] === bans.alphaLower &&
    written[3] === bans.alphaUpper &&
    written[4] === half &&
    written[5] === sphereHeight
  ) {
    return;
  }

  written[0] = bans.lower;
  written[1] = bans.upper;
  written[2] = bans.alphaLower;
  written[3] = bans.alphaUpper;
  written[4] = half;
  written[5] = sphereHeight;
  HORIZON_LAYER.bans.value.set(
    bans.lower,
    bans.upper,
    bans.alphaLower,
    bans.alphaUpper
  );
  HORIZON_LAYER.box.value.set(half, sphereHeight, 0);
};

/** Writes the original's fog ramp the geometry share reads (`world-fog-modern.ts`, on a seed or a lever write). */
// spec: docs/modern-rendering/fog.md#the-horizon-layer-t-517-part-i
export const setHorizonRamp = (start: number, end: number) => {
  HORIZON_LAYER.ramp.value.set(start, Math.max(end, start + 1e-3), 0);
};

/** The geometry share at a world distance on the GPU ({@link horizonFarShare}). */
export const horizonFarShareNode = (distance: Node<'float'>): Node<'float'> => {
  const { ramp } = HORIZON_LAYER;

  return distance.sub(ramp.x).div(ramp.y.sub(ramp.x)).saturate();
};

/** Clears the bans (a sky disposed): the layer draws nothing until the next sky writes its own. */
export const clearHorizonBans = () => {
  HORIZON_LAYER.bans.value.set(0, 0, 0, 0);
  written.fill(Number.NaN);
};

/** {@link horizonBandAt} for a unit view direction `d` (scene axes, y up), times the `strength` lever. */
// spec: docs/modern-rendering/fog.md#the-horizon-layer-t-517-part-i
export const horizonWeight = (d: Node<'vec3'>): Node<'float'> => {
  const { bans, box, falloff, strength } = HORIZON_LAYER;
  const h = d.y.mul(box.x).div(max(d.x.abs(), d.z.abs()).max(1e-4));
  const stretched = bans.x.add(h.sub(bans.x).div(max(falloff, 1e-3)));
  const lowerToUpper = stretched
    .sub(bans.x)
    .div(bans.y.sub(bans.x).max(1e-6))
    .saturate();
  const upperToTop = stretched
    .sub(bans.y)
    .div(box.y.sub(bans.y).max(1e-6))
    .saturate();
  const band = select(
    stretched.lessThanEqual(bans.y),
    mix(float(1), bans.z, lowerToUpper),
    mix(bans.z, bans.w, upperToTop)
  );
  // A sky with no bans written (all 0, upper = lower) draws no layer.
  const built = select(bans.y.greaterThan(bans.x), float(1), float(0));

  return band.mul(strength).mul(built).saturate();
};

/**
 * The linear value whose sRGB encoding is Khronos PBR Neutral's start of compression (0.76, `output-transform.ts`
 * `NEUTRAL_START`): `sRGBTransferEOTF(0.76)`. Below it the Modern curve is near linear, so its inverse stays small.
 */
export const LINEAR_RANGE = 0.538;

/**
 * The layer's colour: the mission's fog colour times the sky tint, as the Modern output shows Classic's bans. On
 * geometry (`geometry` true) the colour is first scaled, hue kept, so its peak stays under {@link LINEAR_RANGE}: a far
 * point can lie under a translucent surface (world_3's seabed under its 0.4-opacity sea), which blends in linear light
 * before the curve, and the curve's inverse of a saturated display colour in its shoulder (world_3's (0, 0.5, 1):
 * blue 1 inverts to about 4.4) outweighed the surface, reading cobalt where Classic is milky teal.
 */
export const horizonColour = (geometry = false): Node<'vec3'> => {
  const colour = (HORIZON_LAYER.colour as unknown as Node<'vec3'>).mul(
    HORIZON_LAYER.tint
  );
  const peak = max(colour.x, max(colour.y, colour.z));
  const kept = geometry
    ? colour.mul(float(LINEAR_RANGE).div(peak.max(LINEAR_RANGE)))
    : colour;

  return classicSurfaceThroughOutput(kept, float(1));
};

/**
 * `colour` with the horizon layer over it at `weight` (0 leaves it, 1 is the layer's colour); the colour and its inverse
 * output are evaluated only where the weight is above 1/1024.
 */
// spec: docs/modern-rendering/fog.md#the-horizon-layer-t-517-part-i
export const applyHorizonLayer = (
  colour: Node<'vec3'>,
  weight: Node<'float'>,
  geometry = false
): Node<'vec3'> =>
  Fn(() => {
    const result = vec3(colour).toVar();

    If(weight.greaterThan(1 / 1024), () => {
      result.assign(mix(result, horizonColour(geometry), weight));
    });

    return result;
  })();
