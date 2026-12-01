// The indirect boost (T-517 Part J; global-illumination.md "Indirect boost"): two controls that scale the sky's and
// the sun's contribution to the indirect light only, so shaded ground stays readable without a flat ambient and
// without brightening the drawn sky or the direct sun (the method Blizzard describes for WoW's GI: boost the sun and
// sky in the GI, not their on-screen look). Each is a `gi` lever times the map's look value (`MAP_LOOKS`
// `giSkyBoost`, `giSunBoost`):
//   - the sky boost scales the sky ambient at every Modern level (the `getGI` sky term) and the sky the probe rays see
//     on a miss (the bake's sky coefficients);
//   - the sun boost scales the sun light the probe rays gather at their hits (the bake's `sunRadiance`), so only the
//     bounced sun. Levels without probes (GI quality low and medium) have no sun term in the indirect light, so it
//     changes nothing there.
// Neither reaches the sun light the materials take directly, the sky the screen shows, the clouds or bloom. Pure: no
// three.js, so Bun tests run it.
// spec: docs/modern-rendering/global-illumination.md#indirect-boost-t-517-part-j
import type { GiTuning } from './probe-gi-params.ts';

/** The boost levers. */
type BoostLevers = Pick<GiTuning, 'skyBoost' | 'sunBoost'>;

/** The map's boost look values. */
type BoostLook = { readonly giSkyBoost: number; readonly giSunBoost: number };

/** The sky's indirect boost: the `gi.skyBoost` lever times the map's `giSkyBoost`. */
export const skyIndirectBoost = (tuning: BoostLevers, look: BoostLook) =>
  tuning.skyBoost * look.giSkyBoost;

/** The sun's indirect boost: the `gi.sunBoost` lever times the map's `giSunBoost`. */
export const sunIndirectBoost = (tuning: BoostLevers, look: BoostLook) =>
  tuning.sunBoost * look.giSunBoost;

/**
 * The sky ambient's level: `ambient.intensity` times the look's sky ambient (`look.ambient`, the Classic balance, T-467)
 * times the sky's indirect boost.
 */
export const skyIndirectLevel = (
  ambientIntensity: number,
  lookAmbient: number,
  tuning: BoostLevers,
  look: BoostLook
) => ambientIntensity * lookAmbient * skyIndirectBoost(tuning, look);

/** What the probe bake reads of the sun light (the light object itself is never written). */
type SunLight = {
  readonly color: {
    readonly b: number;
    readonly g: number;
    readonly r: number;
  };
  readonly intensity: number;
};

/**
 * Writes the sun radiance the probe rays gather at a hit into `out`: the sun light's colour times its intensity, the
 * mean cloud transmittance and the sun's indirect boost. The direct sun is the light object, which this only reads.
 */
export const probeSunRadianceInto = <
  T extends { set: (r: number, g: number, b: number) => unknown }
>(
  out: T,
  sun: SunLight,
  cloudTransmittance: number,
  tuning: BoostLevers,
  look: BoostLook
): T => {
  const scale =
    sun.intensity * cloudTransmittance * sunIndirectBoost(tuning, look);

  out.set(sun.color.r * scale, sun.color.g * scale, sun.color.b * scale);

  return out;
};

/**
 * Writes the flat-ground sun bounce into `out` (irradiance before the normal's share): what the probes' first bounce
 * gathers from open ground, for the levels without probes. A flat ground of albedo `a` under the sun's irradiance
 * `E = sun x max(toSun.y, 0)` sends `a E / pi` up as radiance; a surface sees the ground's share `(1 - n.y) / 2` of
 * it, so its irradiance is `a E (1 - n.y) / 2` (the shader applies the share). Times the sun's indirect boost; the
 * direct sun is the light object, which this only reads.
 */
export const flatSunBounceInto = <
  T extends { set: (r: number, g: number, b: number) => unknown }
>(
  out: T,
  sun: SunLight,
  toSunY: number,
  groundAlbedo: number,
  tuning: BoostLevers,
  look: BoostLook
): T =>
  probeSunRadianceInto(
    out,
    sun,
    Math.max(toSunY, 0) * groundAlbedo,
    tuning,
    look
  );
