// The Modern output transform's values and its look-development levers (ADR 0051). The shape and exposure of the `tone`
// group are what the Modern curve (`output-transform.ts`) reads whenever the frame is lit by the real-time model; the
// `tone.enabled` and `tone.curve` levers and the `grade` group are debug comparisons that replace or follow it
// (`tone-grade.ts`, debug builds only; `docs/modern-rendering/reference-frame.md`, "Tone and grade"). Pure data:
// `@botzin/levers/schema` is allowed in production, and nothing here builds a node.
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

/** The tone group: whether the curve runs, which curve, and the exposure, saturation and shape it uses. */
export const toneLevers = defineLevers(
  'tone',
  {
    contrast: {
      cite: 'Lottes, "Advanced Techniques and Optimization of HDR Color Pipelines", GDC 2016: contrast `a`; default fitted to the reference curve (docs/modern-rendering/reference-frame.md)',
      number: [1.08, 0.5, 2.5, 0.01]
    },
    curve: {
      cite: 'debug comparison when `tone.enabled`: painterly = the Lottes curve shaped like the reference (the shipped one, ADR 0051); the others are three.js r187 tone-mapping functions',
      options: TONE_CURVES,
      value: 'painterly'
    },
    enabled: {
      cite: 'debug override, off by default: the Modern output always runs the painterly curve (ADR 0051); on, `tone.curve` replaces it for a comparison',
      flag: false
    },
    exposure: {
      cite: 'ADR 0051 as amended by T-467: chosen with the Modern sun look (`look.sunGain` 2.2, `look.ambient` 0.3) so the four kitchen sinks sit near the reference frames\' luma percentiles (reference-frame.md "Look calibration"); was 0.7, the Classic-median match under the Classic light balance. The reference sets one constant per place too',
      number: [0.5, 0.05, 8, 0.01]
    },
    midOut: {
      cite: 'Lottes `midOut`: displayed linear value of a scene mid grey of 0.18; 0.43 is the reference fit (about 0.69 encoded)',
      number: [0.43, 0.05, 0.8, 0.01]
    },
    saturation: {
      cite: 'mix against Rec. 709 luminance before the curve; 1.03 in the reference park, 1.00 at the harbour, whose LUT grade then adds colour; 1.1 stands in for that grade (T-467, ADR 0051 amendment: no LUT shipped)',
      number: [1.1, 0, 2, 0.01]
    },
    shoulder: {
      cite: 'Lottes shoulder `d`; default fitted to the reference curve',
      number: [1.48, 0.5, 2.5, 0.01]
    },
    whitePoint: {
      cite: 'Lottes `hdrMax`: the scene value shown as white; the reference reaches white at 1.0 after exposure',
      number: [1, 0.5, 16, 0.05]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/features/tone-params.ts'
  }
);

/** The colour grades built in code, and `custom` for one loaded with `match.loadLut( url )`. */
export const GRADE_LUTS = [
  'neutral',
  'warm',
  'cool',
  'sunset',
  'teal-orange',
  'muted',
  'custom'
] as const;

/** The grade group: a 3D lookup table applied to the displayed image, after the tone curve and the encode. */
export const gradeLevers = defineLevers(
  'grade',
  {
    enabled: {
      cite: 'off by default; the reference grades with a 32x32x32 LUT after its tone curve',
      flag: false
    },
    lut: {
      cite: 'procedural grades (apps/game/src/render-kit/stack/features/tone-grade.ts), or a .cube file loaded by match.loadLut',
      options: GRADE_LUTS,
      value: 'neutral'
    },
    strength: {
      cite: 'mix between the ungraded and graded image (three.js r187 `lut3D` intensity)',
      number: [1, 0, 1, 0.01]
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
 * scene mid grey `midIn` at `midOut` and the scene value `hdrMax` at 1.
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
 * The Modern output transform on one linear colour, on the CPU (the twin of `output-transform.ts`, for tests and
 * checks): exposure, saturation against luminance, each channel held at the white point, the Lottes curve, clamped to
 * 0..1. Returns display-linear values.
 */
// spec: docs/adr/0051-modern-output-transform.md#decision
export const modernTone = (
  rgb: readonly [number, number, number],
  shape: {
    readonly contrast: number;
    readonly exposure: number;
    readonly midOut: number;
    readonly saturation: number;
    readonly shoulder: number;
    readonly whitePoint: number;
  }
): [number, number, number] => {
  const { b, c } = lottesCoefficients(shape);
  const linear = rgb.map((value) => value * shape.exposure);
  const grey =
    LUMA_709[0] * (linear[0] ?? 0) +
    LUMA_709[1] * (linear[1] ?? 0) +
    LUMA_709[2] * (linear[2] ?? 0);
  /** One channel through saturation, the white-point hold, the curve and the clamp. */
  const channel = (value: number) => {
    const saturated = Math.max(0, grey + (value - grey) * shape.saturation);
    const xa = Math.min(saturated, shape.whitePoint) ** shape.contrast;

    return Math.min(1, Math.max(0, xa / (xa ** shape.shoulder * b + c)));
  };

  return [
    channel(linear[0] ?? 0),
    channel(linear[1] ?? 0),
    channel(linear[2] ?? 0)
  ];
};
