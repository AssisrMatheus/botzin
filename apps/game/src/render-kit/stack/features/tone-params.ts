// The Modern output transform's values and its look-development levers (ADR 0051, Amendment 2, T-517). The exposure,
// saturation and shadow-anchor contrast of the `tone` group are what the Modern curve (`output-transform.ts`) reads
// whenever the frame is lit by the real-time model; the `tone.enabled` and `tone.curve` levers are debug comparisons
// that replace it (`tone-grade.ts`, debug builds only). The `grade` group tunes the shipped per-map procedural 32^3
// display LUT (or selects a debug `.cube` override). Pure data: `@botzin/levers/schema` is allowed in production, and
// nothing here builds a node.
// spec: docs/adr/0051-modern-output-transform.md
import { defineLevers } from '@botzin/levers/schema';

/** The tone curves the `tone.curve` lever chooses between, in the order the shader's selector uses. */
export const TONE_CURVES = [
  'painterly',
  'agx',
  'aces',
  'neutral',
  'reinhard',
  'none'
] as const;

/** Linear mid-grey pivot for the pre-curve shadow-anchor contrast (ADR 0051 Amendment 2). */
export const CONTRAST_PIVOT = 0.18;

/** Hard guardrails for procedural per-map display grades (T-517, ADR 0051 Amendment 2). */
export const GRADE_LIMITS = {
  contrastMax: 0.1,
  saturationMax: 1.3,
  saturationMin: 0.7,
  tintMax: 0.035,
  whiteBalanceOffsetMax: 0.06
} as const;

/** The tone group: whether a debug override curve runs, which curve, and the exposure, saturation and shape it uses. */
export const toneLevers = defineLevers(
  'tone',
  {
    contrast: {
      cite: 'ADR 0051 Amendment 2 (T-517): gentle pre-curve shadow-anchor contrast pivoted about 0.18 linear (also Lottes `a` when comparing `painterly`)',
      number: [1.04, 0.5, 2.5, 0.01]
    },
    curve: {
      cite: 'debug comparison when `tone.enabled`: neutral = Khronos PBR Neutral (the shipped Modern operator, ADR 0051 Amendment 2); painterly = the former Lottes fit; the others are three.js r187 tone-mapping functions',
      options: TONE_CURVES,
      value: 'neutral'
    },
    enabled: {
      cite: 'debug override, off by default: the Modern output always runs Khronos PBR Neutral (ADR 0051 Amendment 2); on, `tone.curve` replaces it for a comparison',
      flag: false
    },
    exposure: {
      cite: 'ADR 0051 Amendment 2 (T-517): base exposure for Khronos PBR Neutral (0.85, scaled per map by `activeLook.exposureBias`); was 0.5 under the lifted Lottes fit',
      number: [0.85, 0.05, 8, 0.01]
    },
    midOut: {
      cite: 'debug `painterly` (Lottes) `midOut`: displayed linear value of a scene mid grey of 0.18; 0.43 is the reference fit',
      number: [0.43, 0.05, 0.8, 0.01]
    },
    saturation: {
      cite: 'ADR 0051 Amendment 2 (T-517): mix against Rec. 709 luminance before the curve; 1.05 keeps hand-painted colour crisp alongside the per-map 32^3 LUT grade',
      number: [1.05, 0, 2, 0.01]
    },
    shoulder: {
      cite: 'debug `painterly` (Lottes) shoulder `d`; default fitted to the reference curve',
      number: [1.48, 0.5, 2.5, 0.01]
    },
    whitePoint: {
      cite: 'debug `painterly` (Lottes) `hdrMax`: the scene value shown as white',
      number: [1, 0.5, 16, 0.05]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/features/tone-params.ts'
  }
);

/** The LUT sources the `grade.lut` lever chooses between: the shipped per-map procedural 32^3 table or a debug `.cube`. */
export const GRADE_LUTS = ['map', 'custom'] as const;

/** The grade group: controls the shipped per-map procedural 32^3 LUT in the `display` slot and debug `.cube` overrides. */
export const gradeLevers = defineLevers(
  'grade',
  {
    contrast: {
      cite: 'ADR 0051 Amendment 2 (T-517): additive S-contrast offset over the map grade row, clamped within +-0.10',
      number: [0, -0.1, 0.1, 0.005]
    },
    enabled: {
      cite: 'ADR 0051 Amendment 2 (T-517): on by default in Modern; applies the mission-anchored procedural 32^3 LUT in the `display` slot (Classic never builds it)',
      flag: true
    },
    lut: {
      cite: 'ADR 0051 Amendment 2 (T-517): `map` bakes the active map row into one reused 32^3 Data3DTexture; `custom` selects a debug `.cube` file loaded by `match.loadLut`',
      options: GRADE_LUTS,
      value: 'map'
    },
    saturation: {
      cite: 'ADR 0051 Amendment 2 (T-517): multiplies the active map grade row saturation (1 = the row), clamped to [0.7, 1.3]',
      number: [1, 0.7, 1.3, 0.01]
    },
    strength: {
      cite: 'scales the active map grade row strength (mix between ungraded and graded display image, three.js r187 `lut3D` intensity)',
      number: [1, 0, 1, 0.01]
    },
    tint: {
      cite: 'ADR 0051 Amendment 2 (T-517): additive green/magenta white-balance offset over the map grade row, clamped within +-0.06',
      number: [0, -0.06, 0.06, 0.002]
    },
    tintScale: {
      cite: 'ADR 0051 Amendment 2 (T-517): scales the active map grade row shadow and highlight tints (1 = the row; each channel clamped within +-0.035)',
      number: [1, 0, 2, 0.05]
    },
    warmth: {
      cite: 'ADR 0051 Amendment 2 (T-517): additive red(+)/blue(-) white-balance offset over the map grade row, clamped within +-0.06',
      number: [0, -0.06, 0.06, 0.002]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/features/tone-params.ts'
  }
);

/** The live tone values the tone node reads each frame; the lever group writes into it (debug builds). */
export const toneParams: {
  -readonly [
    K in keyof typeof toneLevers.defaults
  ]: (typeof toneLevers.defaults)[K];
} = { ...toneLevers.defaults };

/** The live grade values the grade stage reads each frame; the lever group writes into it (debug builds). */
export const gradeParams: {
  -readonly [
    K in keyof typeof gradeLevers.defaults
  ]: (typeof gradeLevers.defaults)[K];
} = { ...gradeLevers.defaults };

/**
 * The Lottes curve's two derived coefficients for a shape (GDC 2016): with `x^a / ( (x^a)^d x b + c )`, they place a
 * scene mid grey `midIn` at `midOut` and the scene value `hdrMax` at 1. Kept for the debug `painterly` comparison curve.
 */
export const lottesCoefficients = (shape: {
  readonly contrast: number;
  readonly midOut: number;
  readonly shoulder: number;
  readonly whitePoint: number;
}) => {
  const midIn = 0.18;
  const a = shape.contrast;
  const d = shape.shoulder;
  const midA = midIn ** a;
  const whiteA = shape.whitePoint ** a;
  const denominator = (whiteA ** d - midA ** d) * shape.midOut;
  const b = (-midA + whiteA * shape.midOut) / denominator;
  const c =
    (whiteA ** d * midA - whiteA * midA ** d * shape.midOut) / denominator;

  return { b, c };
};

/** Rec. 709 luminance weights: the saturation's grey. */
const LUMA_709 = [0.2126, 0.7152, 0.0722] as const;

/**
 * Khronos PBR Neutral tone mapping on one exposed linear RGB colour (the CPU twin of three.js r187
 * `neutralToneMapping` in `src/nodes/display/ToneMappingFunctions.js:173-200`).
 */
// spec: docs/adr/0051-modern-output-transform.md#amendment-2-t-517-2026-11-29-khronos-pbr-neutral-unclamped-hdr-and-per-map-procedural-grade
export const neutralTone = (
  rgb: readonly [number, number, number]
): [number, number, number] => {
  const startCompression = 0.8 - 0.04;
  const desaturation = 0.15;
  const x = Math.min(rgb[0], rgb[1], rgb[2]);
  const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  let r = rgb[0] - offset;
  let g = rgb[1] - offset;
  let b = rgb[2] - offset;
  const peak = Math.max(r, g, b);

  if (peak < startCompression) {
    return [
      Math.min(1, Math.max(0, r)),
      Math.min(1, Math.max(0, g)),
      Math.min(1, Math.max(0, b))
    ];
  }

  const d = 1 - startCompression;
  const newPeak = 1 - (d * d) / (peak + d - startCompression);
  const scale = newPeak / peak;

  r *= scale;
  g *= scale;
  b *= scale;

  const mixFactor = 1 - 1 / (desaturation * (peak - newPeak) + 1);

  return [
    Math.min(1, Math.max(0, r + (newPeak - r) * mixFactor)),
    Math.min(1, Math.max(0, g + (newPeak - g) * mixFactor)),
    Math.min(1, Math.max(0, b + (newPeak - b) * mixFactor))
  ];
};

/**
 * The Modern output transform on one linear colour, on the CPU (the twin of `output-transform.ts`, for tests and
 * checks): exposure, saturation against Rec. 709 luminance, gentle shadow-anchor contrast pivoted about 0.18, then
 * Khronos PBR Neutral (`neutralTone`), clamped to 0..1. Returns display-linear values.
 */
// spec: docs/adr/0051-modern-output-transform.md#amendment-2-t-517-2026-11-29-khronos-pbr-neutral-unclamped-hdr-and-per-map-procedural-grade
export const modernTone = (
  rgb: readonly [number, number, number],
  shape: {
    readonly contrast: number;
    readonly exposure: number;
    readonly saturation: number;
  }
): [number, number, number] => {
  const lr = Math.max(0, rgb[0] * shape.exposure);
  const lg = Math.max(0, rgb[1] * shape.exposure);
  const lb = Math.max(0, rgb[2] * shape.exposure);
  const grey = LUMA_709[0] * lr + LUMA_709[1] * lg + LUMA_709[2] * lb;

  /** One channel through saturation and the 0.18-pivoted shadow-anchor contrast. */
  const preCurve = (value: number) => {
    const saturated = Math.max(0, grey + (value - grey) * shape.saturation);

    return saturated > 0
      ? CONTRAST_PIVOT * (saturated / CONTRAST_PIVOT) ** shape.contrast
      : 0;
  };

  return neutralTone([preCurve(lr), preCurve(lg), preCurve(lb)]);
};
