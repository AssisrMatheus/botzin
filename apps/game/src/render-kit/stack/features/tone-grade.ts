// Look development for the Modern output (debug builds only): a tone curve inside the `output` stage, before the
// encode, and a colour grade (a 3D lookup table) in the `display` slot, after the encode. Both follow the `tone` and
// `grade` lever groups (`tone-params.ts`) and run only while the Modern preset is active, so Classic's graph never
// holds them. Reached by `await import()` behind `DEBUG_BUILD` in `scenes/match/debug-seam.ts`; no production bundle carries it.
//
// Why the grade sits after the encode: a LUT is authored on displayed images (a graded screenshot, a .cube from an
// editor) and indexes display-referred 0-1 values, which is also where the reference grades, after its tone curve
// (`docs/modern-rendering/reference-frame.md`, "Tone and grade"). Grading the linear HDR colour would need a log
// encoding and a LUT authored for it, and would be undone by any later curve change.
import { LUTCubeLoader } from 'three/addons/loaders/LUTCubeLoader.js';
import { lut3D } from 'three/addons/tsl/display/Lut3DNode.js';
import {
  acesFilmicToneMapping,
  agxToneMapping,
  clamp,
  dot,
  float,
  mix,
  neutralToneMapping,
  pow,
  reinhardToneMapping,
  texture3D,
  uniform,
  vec3,
  vec4
} from 'three/tsl';
import {
  ClampToEdgeWrapping,
  Data3DTexture,
  LinearFilter,
  type Node,
  RGBAFormat,
  UnsignedByteType
} from 'three/webgpu';

import type { Pipeline } from '../pipeline.ts';

import {
  type GRADE_LUTS,
  gradeParams,
  lottesCoefficients,
  TONE_CURVES,
  toneParams
} from './tone-params.ts';

/** Edge length of the procedural grading tables: the reference's 32x32x32. */
const LUT_SIZE = 32;

/** Rec. 709 luminance weights. */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** A grade: maps one displayed colour (0-1 per channel) to another. */
type Grade = (
  r: number,
  g: number,
  b: number
) => readonly [number, number, number];

/** Clamps a channel to the displayable range. */
const unit = (value: number) => Math.min(1, Math.max(0, value));

/** Moves a colour away from (above 1) or toward (below 1) its luminance. */
const saturate = (r: number, g: number, b: number, amount: number) => {
  const l = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;

  return [
    l + (r - l) * amount,
    l + (g - l) * amount,
    l + (b - l) * amount
  ] as const;
};

/** The procedural grades; each is a small, readable starting point, not a copy of any game's table. */
const GRADES: Readonly<
  Record<Exclude<(typeof GRADE_LUTS)[number], 'custom'>, Grade>
> = {
  /** Blue raised, red lowered. */
  cool: (r, g, b) => [r * 0.93, g * 0.99, b * 1.06 + 0.01],
  /** Less saturated, with a little more mid-tone contrast. */
  muted: (r, g, b) => {
    const [mr, mg, mb] = saturate(r, g, b, 0.7);
    // A gentle S around mid grey keeps the muted image from going flat.
    /** The S curve on one channel. */
    const curve = (v: number) => v + 0.15 * v * (1 - v) * (v - 0.5) * 4;

    return [curve(mr), curve(mg), curve(mb)];
  },
  /** The identity table: shows the grade's sampling alone. */
  neutral: (r, g, b) => [r, g, b],
  /** Warm, pink and orange, like the reference harbour at sunset. */
  sunset: (r, g, b) => {
    const l = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
    const [sr, sg, sb] = saturate(r, g, b, 1.1);

    // Magenta lifted into the shadows, orange pushed into the highlights.
    return [
      sr + 0.035 * (1 - l) + 0.06 * l,
      sg - 0.01 * (1 - l) + 0.02 * l,
      sb + 0.045 * (1 - l) - 0.06 * l
    ];
  },
  /** Teal shadows, orange highlights. */
  'teal-orange': (r, g, b) => {
    const l = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
    const [sr, sg, sb] = saturate(r, g, b, 1.15);
    const shadow = (1 - l) ** 2;
    const light = l ** 2;

    return [
      sr - 0.05 * shadow + 0.07 * light,
      sg + 0.02 * shadow + 0.02 * light,
      sb + 0.05 * shadow - 0.07 * light
    ];
  },
  /** Red raised, blue lowered. */
  warm: (r, g, b) => [r * 1.06 + 0.01, g * 1.01, b * 0.92]
};

/** Bakes a grade into a 32x32x32 RGBA8 3D texture, red fastest (the layout three's `lut3D` and `.cube` files use). */
const bakeGrade = (grade: Grade) => {
  const data = new Uint8Array(LUT_SIZE ** 3 * 4);
  const step = 1 / (LUT_SIZE - 1);
  let offset = 0;

  for (let blue = 0; blue < LUT_SIZE; blue += 1) {
    for (let green = 0; green < LUT_SIZE; green += 1) {
      for (let red = 0; red < LUT_SIZE; red += 1) {
        const [r, g, b] = grade(red * step, green * step, blue * step);

        data[offset] = Math.round(unit(r) * 255);
        data[offset + 1] = Math.round(unit(g) * 255);
        data[offset + 2] = Math.round(unit(b) * 255);
        data[offset + 3] = 255;
        offset += 4;
      }
    }
  }

  const texture = new Data3DTexture(data, LUT_SIZE, LUT_SIZE, LUT_SIZE);

  texture.format = RGBAFormat;
  texture.type = UnsignedByteType;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.wrapR = ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  return texture;
};

/** Builds the tone transform: exposure, saturation, then the selected curve, all read live from `toneParams`. */
const createToneTransform = () => {
  const exposure = uniform(toneParams.exposure).onFrameUpdate(
    () => toneParams.exposure
  );
  const saturation = uniform(toneParams.saturation).onFrameUpdate(
    () => toneParams.saturation
  );
  const contrast = uniform(toneParams.contrast).onFrameUpdate(
    () => toneParams.contrast
  );
  const shoulder = uniform(toneParams.shoulder).onFrameUpdate(
    () => toneParams.shoulder
  );
  // One weight per curve, exactly one of them 1: a nested `select` chain over these vec3 branches drew black for
  // every branch but the first in r186 (checked in the browser, 2026-11-10), so the curves are blended by weights.
  const weights = TONE_CURVES.map((name) =>
    uniform(0).onFrameUpdate(() => (toneParams.curve === name ? 1 : 0))
  );
  const coefficientB = uniform(0).onFrameUpdate(
    () => lottesCoefficients(toneParams).b
  );
  const coefficientC = uniform(1).onFrameUpdate(
    () => lottesCoefficients(toneParams).c
  );

  /** The tone curve on one linear HDR colour; returns display-linear colour for the `output` stage to encode. */
  return (color: Node) => {
    // The `output` stage hands over the pipeline's RGBA colour; the bloom stage reads it the same way.
    const rgba = color as Node<'vec4'>;
    const linear = rgba.rgb.mul(exposure);
    const luminance = dot(linear, vec3(...LUMA));
    const graded = mix(vec3(luminance), linear, saturation).max(0);
    // Lottes (GDC 2016): x^a / ( (x^a)^d b + c ), per channel as the reference applies its curve.
    const xa = pow(graded, vec3(contrast));
    const painterly = clamp(
      xa.div(pow(xa, vec3(shoulder)).mul(coefficientB).add(coefficientC)),
      0,
      1
    );
    const one = float(1);
    // Exposure is already applied, so three's operators run at 1. Every curve is evaluated and weighted: a lever
    // changes the curve without a rebuild, and the cost does not matter in a debug build. Each curve is finite for
    // non-negative input, so a zero weight never meets a NaN.
    const curves: readonly Node<'vec3'>[] = [
      painterly,
      // three's tone-mapping functions are typed as plain nodes; they return the vec3 colour.
      agxToneMapping(graded, one) as Node<'vec3'>,
      acesFilmicToneMapping(graded, one) as Node<'vec3'>,
      neutralToneMapping(graded, one) as Node<'vec3'>,
      reinhardToneMapping(graded, one) as Node<'vec3'>,
      clamp(graded, 0, 1)
    ];
    const toned = curves
      .map((node, index) => node.mul(weights[index] ?? 0))
      .reduce((sum, term) => sum.add(term));

    return vec4(toned, rgba.a);
  };
};

/** Creates the tone and grade controller over the match pipeline; `sync` runs once per frame before the draw. */
export const createToneGrade = (pipeline: Pipeline) => {
  const tone = createToneTransform();
  const tables = new Map(
    Object.entries(GRADES).map(
      ([name, grade]) => [name, bakeGrade(grade)] as const
    )
  );
  let custom:
    undefined | { readonly size: number; readonly texture: Data3DTexture };
  const neutral = tables.get('neutral');

  if (neutral === undefined) {
    return new Error('the neutral grade is missing');
  }

  const lutNode = texture3D(neutral);
  const strength = uniform(gradeParams.strength).onFrameUpdate(
    () => gradeParams.strength
  );
  let gradeNode: ReturnType<typeof lut3D> | undefined;
  let toneOn = false;
  let gradeOn = false;
  let shownLut = '';

  /** Points the grade at the table the `grade.lut` lever names (`custom` falls back to neutral until one loads). */
  const selectTable = () => {
    if (gradeParams.lut === shownLut) return;
    shownLut = gradeParams.lut;
    const chosen =
      gradeParams.lut === 'custom' && custom !== undefined
        ? custom
        : { size: LUT_SIZE, texture: tables.get(gradeParams.lut) ?? neutral };

    lutNode.value = chosen.texture;
    if (gradeNode !== undefined) gradeNode.size.value = chosen.size;
  };

  return {
    /** Frees the tables and takes both effects out of the graph. */
    dispose: () => {
      if (toneOn) pipeline.setTone(undefined);
      if (gradeOn) pipeline.removeStage('grade');
      toneOn = false;
      gradeOn = false;
      for (const table of tables.values()) table.dispose();
      custom?.texture.dispose();
    },
    /**
     * Loads a `.cube` LUT (Resolve, Photoshop, OCIO exports) as the `custom` grade and selects it. The file's domain is
     * taken as 0-1, the usual case for display LUTs.
     */
    loadCube: async (url: string) => {
      try {
        const result = await new LUTCubeLoader().loadAsync(url);

        custom?.texture.dispose();
        custom = { size: result.size, texture: result.texture3D };
        gradeParams.lut = 'custom';
        shownLut = '';

        return undefined;
      } catch (error) {
        return error instanceof Error ? error : new Error(String(error));
      }
    },
    /** Adds or removes the tone curve and the grade to match the levers, Modern only; changes rebuild the graph. */
    sync: (modern: boolean) => {
      const wantTone = modern && toneParams.enabled;

      if (wantTone !== toneOn) {
        pipeline.setTone(wantTone ? tone : undefined);
        toneOn = wantTone;
      }

      const wantGrade = modern && gradeParams.enabled;

      if (wantGrade && !gradeOn) {
        const failure = pipeline.addStage({
          /** Grades the displayed image through the selected 3D table. */
          build: (previous: Node) => {
            gradeNode = lut3D(previous, lutNode, LUT_SIZE, strength);
            shownLut = '';
            selectTable();

            return gradeNode;
          },
          enabled: true,
          id: 'grade',
          slot: 'display'
        });

        gradeOn = failure === undefined;
      } else if (!wantGrade && gradeOn) {
        pipeline.removeStage('grade');
        gradeOn = false;
        gradeNode = undefined;
      }

      if (gradeOn) selectTable();
    }
  };
};
