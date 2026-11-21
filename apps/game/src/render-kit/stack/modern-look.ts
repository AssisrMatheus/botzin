// The Modern look of the real-time sun (T-467): how much stronger and how much more coloured than the mission's
// `Sun.color` the sun is while the frame is lit by the real-time model. The original's sun and ambient were authored
// for an identity, clamped output where the flat ambient is about as bright as the sun on flat ground (world_1: sun
// (0.7, 0.7, 0.6) at 25 degrees, ambient (0.3, 0.3, 0.25)); the reference frames light hand-painted textures with a
// strongly coloured HDR sun several times its ambient (sun (1.91, 0.89, 0.31) in the park, no hemisphere ambient:
// `docs/modern-rendering/research/capture-lighting-shadows-ao.md` section 6). These values keep each mission's own hue
// and push it the reference's way. Authored Modern look values, not original ones; the Classic (baked) lighting never
// reads them. Pure data and one pure function: `@botzin/levers/schema` is allowed in production.
// spec: docs/modern-rendering/reference-frame.md#look-calibration
import { defineLevers } from '@botzin/levers/schema';

/** The `look` group (development and debug builds only, INV-LEVERS-001): the real-time sun over the mission's. */
// spec: docs/modern-rendering/reference-frame.md#look-calibration
export const modernLookLevers = defineLevers(
  'look',
  {
    ambient: {
      cite: "T-467 look value: the real-time model's sky ambient level against the mission's `Sun.ambient` (1 = the mission's, the Classic balance). It scales the interim hemisphere and the Modern sky ambient (`ambient.intensity` multiplies it); the probes' sun bounce is not scaled. The reference has no hemisphere ambient at all, only probe GI (capture-lighting-shadows-ao.md section 6)",
      number: [0.3, 0, 2, 0.05]
    },
    sunGain: {
      cite: "T-467 look value: scales the mission's `Sun.color` in the real-time model (1 = the mission's). Chosen with the exposure so a sunlit surface leads its shaded side the way the reference's sun leads its probe-only ambient (reference-frame.md 'Look calibration')",
      number: [2.2, 0, 6, 0.05]
    },
    sunSaturation: {
      cite: "T-467 look value: the mission sun colour's distance from its own luminance, scaled (1 = the mission's hue as is). The reference's sun is strongly coloured (1.91, 0.89, 0.31); the missions' are near grey (reference-frame.md 'Look calibration')",
      number: [1.8, 0, 4, 0.05]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/modern-look.ts'
  }
);

/** The live `look` values; the lever group writes into it (debug builds) and the scene lighting reads it each frame. */
export const modernLookParams: {
  -readonly [
    K in keyof typeof modernLookLevers.defaults
  ]: (typeof modernLookLevers.defaults)[K];
} = { ...modernLookLevers.defaults };

/** Rec. 709 luminance weights: the grey the saturation scales away from. */
const LUMA_709 = [0.2126, 0.7152, 0.0722] as const;

/**
 * The real-time sun colour for a mission sun colour (linear, as the light holds it): each channel moved away from the
 * colour's luminance by `sunSaturation`, held at 0, then scaled by `sunGain`. Writes into `out` and returns it, so the
 * frame path allocates nothing. At gain 1 and saturation 1 it is the mission's colour exactly.
 */
// spec: docs/modern-rendering/reference-frame.md#look-calibration
export const realtimeSunColourInto = (
  out: [number, number, number],
  mission: readonly [number, number, number],
  look: Readonly<{ sunGain: number; sunSaturation: number }>
): [number, number, number] => {
  const grey =
    LUMA_709[0] * mission[0] +
    LUMA_709[1] * mission[1] +
    LUMA_709[2] * mission[2];

  for (let channel = 0; channel < 3; channel += 1) {
    const value = mission[channel] ?? 0;

    out[channel] =
      Math.max(0, grey + (value - grey) * look.sunSaturation) * look.sunGain;
  }

  return out;
};
