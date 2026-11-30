// The Modern output transform and per-map procedural 32^3 display LUT grade (ADR 0051 Amendment 2, T-517).
//
// 1. Output transform (`createModernOutput`): runs on linear HDR colour inside the `output` stage before the sRGB
//    encode — exposure (shared base times per-map stops), Rec. 709 saturation, gentle pre-curve shadow-anchor contrast
//    pivoted about 0.18, and Khronos PBR Neutral (`neutralToneMapping`, three.js r187). Built only while the frame is
//    lit by the real-time model (`lens-setup.ts`); Classic keeps the identity output.
// 2. Per-map grade (`createModernGrade`): bakes each map's mission-anchored grade row (`modern-look.ts`) into one
//    reused 32x32x32 `Data3DTexture` in the `display` slot, after the encode, with hard anti-slop guardrails clamped
//    in code (white balance within +-0.06, shadow/highlight tints within +-0.035, S-contrast within +-0.10). Re-bakes
//    in place only on map select or `grade` lever change (zero per-frame allocation). Classic never builds it.
// spec: docs/adr/0051-modern-output-transform.md
import { lut3D } from 'three/addons/tsl/display/Lut3DNode.js';
import {
  clamp,
  dot,
  float,
  max,
  min,
  mix,
  neutralToneMapping,
  pow,
  select,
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

import { activeLook, type MapGrade } from '../modern-look.ts';
import {
  CONTRAST_PIVOT,
  GRADE_LIMITS,
  gradeParams,
  toneParams
} from './tone-params.ts';

/** Rec. 709 luminance weights (the saturation's grey and split-tone luma). */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** Edge length of the procedural per-map grading table (the reference's 32x32x32). */
export const GRADE_LUT_SIZE = 32;

/** Floor for linear values entering `pow` in WGSL (avoids undefined `pow(0, y)` while mapping to 0 in sRGB8). */
const POW_FLOOR = 1e-7;

/** Clamps a number to `[min, max]`. */
const clampNumber = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** Clamps a channel to `[0, 1]`. */
const unit = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Clamps a map grade row against the hard ADR 0051 Amendment 2 guardrails (WB offset +-0.06, shadow/highlight tint
 * +-0.035, S-contrast +-0.10, saturation [0.7, 1.3], strength [0, 1]).
 */
// spec: docs/adr/0051-modern-output-transform.md#amendment-2-t-517-2026-11-29-khronos-pbr-neutral-unclamped-hdr-and-per-map-procedural-grade
export const clampMapGrade = (grade: MapGrade): MapGrade => {
  const wbMin = 1 - GRADE_LIMITS.whiteBalanceOffsetMax;
  const wbMax = 1 + GRADE_LIMITS.whiteBalanceOffsetMax;
  const tintMax = GRADE_LIMITS.tintMax;

  return {
    contrast: clampNumber(
      grade.contrast,
      -GRADE_LIMITS.contrastMax,
      GRADE_LIMITS.contrastMax
    ),
    highlightTint: [
      clampNumber(grade.highlightTint[0], -tintMax, tintMax),
      clampNumber(grade.highlightTint[1], -tintMax, tintMax),
      clampNumber(grade.highlightTint[2], -tintMax, tintMax)
    ],
    saturation: clampNumber(
      grade.saturation,
      GRADE_LIMITS.saturationMin,
      GRADE_LIMITS.saturationMax
    ),
    shadowTint: [
      clampNumber(grade.shadowTint[0], -tintMax, tintMax),
      clampNumber(grade.shadowTint[1], -tintMax, tintMax),
      clampNumber(grade.shadowTint[2], -tintMax, tintMax)
    ],
    strength: unit(grade.strength),
    whiteBalance: [
      clampNumber(grade.whiteBalance[0], wbMin, wbMax),
      clampNumber(grade.whiteBalance[1], wbMin, wbMax),
      clampNumber(grade.whiteBalance[2], wbMin, wbMax)
    ]
  };
};

/** Scratch triple the bake writes each table entry through (allocated once). */
const BAKE_SCRATCH: [number, number, number] = [0, 0, 0];

/**
 * The grade maths on one display-referred sRGB triple, for a grade already clamped by {@link clampMapGrade}: white
 * balance, smooth luma-weighted shadow/highlight split-tone (preserving pure black and pure white), Rec. 709 saturation
 * and a gentle midpoint-preserving S-contrast curve. Writes into `out` (allocates nothing); the one implementation
 * {@link evaluateGrade} and {@link bakeGradeInto} share.
 */
const gradeInto = (
  out: [number, number, number],
  r: number,
  g: number,
  b: number,
  grade: MapGrade
) => {
  const r1 = r * grade.whiteBalance[0];
  const g1 = g * grade.whiteBalance[1];
  const b1 = b * grade.whiteBalance[2];
  const luma1 = unit(LUMA[0] * r1 + LUMA[1] * g1 + LUMA[2] * b1);
  // Taper at pure black and pure white so space voids stay black and explosion/cloud whites stay neutral.
  const shadowWeight = (1 - luma1) * (1 - luma1) * Math.min(1, luma1 * 8);
  const highlightWeight = luma1 * luma1 * Math.min(1, (1 - luma1) * 8);
  const r2 =
    r1 +
    grade.shadowTint[0] * shadowWeight +
    grade.highlightTint[0] * highlightWeight;
  const g2 =
    g1 +
    grade.shadowTint[1] * shadowWeight +
    grade.highlightTint[1] * highlightWeight;
  const b2 =
    b1 +
    grade.shadowTint[2] * shadowWeight +
    grade.highlightTint[2] * highlightWeight;
  const luma2 = LUMA[0] * r2 + LUMA[1] * g2 + LUMA[2] * b2;
  const r3 = unit(luma2 + (r2 - luma2) * grade.saturation);
  const g3 = unit(luma2 + (g2 - luma2) * grade.saturation);
  const b3 = unit(luma2 + (b2 - luma2) * grade.saturation);
  const k = grade.contrast * 4;

  out[0] = unit(r3 + k * r3 * (1 - r3) * (r3 - 0.5));
  out[1] = unit(g3 + k * g3 * (1 - g3) * (g3 - 0.5));
  out[2] = unit(b3 + k * b3 * (1 - b3) * (b3 - 0.5));
};

/** Evaluates a bounded procedural grade (clamped by {@link clampMapGrade}) on one display-referred sRGB triple. */
// spec: docs/adr/0051-modern-output-transform.md#amendment-2-t-517-2026-11-29-khronos-pbr-neutral-unclamped-hdr-and-per-map-procedural-grade
export const evaluateGrade = (
  r: number,
  g: number,
  b: number,
  grade: MapGrade
): [number, number, number] => {
  const out: [number, number, number] = [0, 0, 0];

  gradeInto(out, r, g, b, clampMapGrade(grade));

  return out;
};

/**
 * Bakes a bounded procedural grade into an existing 32x32x32 RGBA8 buffer in place (red fastest, matching three.js
 * `lut3D` and `.cube` layout), through the same maths as {@link evaluateGrade}.
 */
// spec: docs/adr/0051-modern-output-transform.md#amendment-2-t-517-2026-11-29-khronos-pbr-neutral-unclamped-hdr-and-per-map-procedural-grade
export const bakeGradeInto = (
  data: Uint8Array,
  grade: MapGrade,
  size = GRADE_LUT_SIZE
) => {
  const clamped = clampMapGrade(grade);
  const step = 1 / (size - 1);
  let offset = 0;

  for (let blue = 0; blue < size; blue += 1) {
    for (let green = 0; green < size; green += 1) {
      for (let red = 0; red < size; red += 1) {
        gradeInto(BAKE_SCRATCH, red * step, green * step, blue * step, clamped);
        data[offset] = Math.round(BAKE_SCRATCH[0] * 255);
        data[offset + 1] = Math.round(BAKE_SCRATCH[1] * 255);
        data[offset + 2] = Math.round(BAKE_SCRATCH[2] * 255);
        data[offset + 3] = 255;
        offset += 4;
      }
    }
  }
};

/** Fixed-point steps of the inverse bake: the grade moves a value by at most a few hundredths, so it settles fast. */
const INVERSE_STEPS = 12;

/**
 * Bakes the inverse of a graded display (`mix(x, grade(x), strength)`, the forward table at its strength) into a
 * 32x32x32 RGBA8 buffer in place, by fixed-point iteration per entry: the display value that the grade turns into each
 * grid value (T-517 Part G: the liquid surfaces pass through it so the grade leaves them as Classic shows them).
 * Allocates nothing.
 */
// spec: docs/modern-rendering/water.md#surface-colour-through-the-modern-output-t-517-part-g
export const bakeInverseGradeInto = (
  data: Uint8Array,
  grade: MapGrade,
  strength: number,
  size = GRADE_LUT_SIZE
) => {
  const clamped = clampMapGrade(grade);
  const step = 1 / (size - 1);
  let offset = 0;

  for (let blue = 0; blue < size; blue += 1) {
    for (let green = 0; green < size; green += 1) {
      for (let red = 0; red < size; red += 1) {
        const tr = red * step;
        const tg = green * step;
        const tb = blue * step;
        let xr = tr;
        let xg = tg;
        let xb = tb;

        for (let i = 0; i < INVERSE_STEPS; i += 1) {
          gradeInto(BAKE_SCRATCH, xr, xg, xb, clamped);
          xr = unit(xr + tr - (xr + (BAKE_SCRATCH[0] - xr) * strength));
          xg = unit(xg + tg - (xg + (BAKE_SCRATCH[1] - xg) * strength));
          xb = unit(xb + tb - (xb + (BAKE_SCRATCH[2] - xb) * strength));
        }

        data[offset] = Math.round(xr * 255);
        data[offset + 1] = Math.round(xg * 255);
        data[offset + 2] = Math.round(xb * 255);
        data[offset + 3] = 255;
        offset += 4;
      }
    }
  }
};

/** Khronos PBR Neutral's start of compression (r187 `neutralToneMapping`: 0.8 - 0.04). */
const NEUTRAL_START = 0.76;

/** Khronos PBR Neutral's desaturation (r187 `neutralToneMapping`). */
const NEUTRAL_DESATURATION = 0.15;

/** The highest display value the inverse aims at: Neutral reaches 1 only at infinity. */
const INVERSE_CEILING = 0.985;

/** The output transform's live inputs, shared by the forward curve and its inverse (one place reads the levers). */
const OUTPUT_UNIFORMS = {
  // T-467 / T-517: per-map output saturation and shadow-anchor contrast scales over the shared values.
  contrast: uniform(toneParams.contrast).onFrameUpdate(
    () => toneParams.contrast * activeLook.contrast
  ),
  // T-467 / T-517: the map look's exposure bias in stops over the shared exposure (one exposure per place).
  exposure: uniform(toneParams.exposure).onFrameUpdate(
    () => toneParams.exposure * 2 ** activeLook.exposureBias
  ),
  saturation: uniform(toneParams.saturation).onFrameUpdate(
    () => toneParams.saturation * activeLook.outputSaturation
  )
};

/** Builds the Modern output transform: exposure, saturation, shadow-anchor contrast and Khronos PBR Neutral. */
// spec: docs/adr/0051-modern-output-transform.md#amendment-2-t-517-2026-11-29-khronos-pbr-neutral-unclamped-hdr-and-per-map-procedural-grade
export const createModernOutput = () => {
  const { contrast, exposure, saturation } = OUTPUT_UNIFORMS;

  /** The curve on one linear HDR colour; returns display-linear colour for the sRGB encode. */
  return (color: Node) => {
    const rgba = color as Node<'vec4'>;
    const linear = rgba.rgb.mul(exposure).max(0);
    const grey = dot(linear, vec3(...LUMA));
    const saturated = mix(vec3(grey), linear, saturation).max(0);
    // Gentle shadow-anchor contrast pivoted about 0.18 linear before Khronos PBR Neutral (ADR 0051 Amendment 2).
    const contrasted = pow(
      saturated.div(CONTRAST_PIVOT).max(POW_FLOOR),
      vec3(contrast)
    ).mul(CONTRAST_PIVOT);
    const toned = clamp(
      neutralToneMapping(contrasted, float(1)) as Node<'vec3'>,
      0,
      1
    );

    return vec4(toned, rgba.a);
  };
};

/**
 * The inverse of {@link createModernOutput}'s curve (T-517 Part G): the linear HDR colour the Modern output turns into
 * the given display-linear colour (each channel in `[0, 1)`, held under {@link INVERSE_CEILING}). Undoes Khronos PBR
 * Neutral exactly (its desaturation toward the new peak, its compression above 0.76 and its toe offset), then the
 * shadow-anchor contrast, the saturation (which keeps luminance) and the exposure. The liquid surfaces use it so they
 * leave the output curve as the Classic frame shows them (`liquid-output.ts`).
 */
// spec: docs/modern-rendering/water.md#surface-colour-through-the-modern-output-t-517-part-g
export const modernOutputInverse = (display: Node<'vec3'>): Node<'vec3'> => {
  const { contrast, exposure, saturation } = OUTPUT_UNIFORMS;
  const y = display.clamp(0, INVERSE_CEILING);
  const newPeak = max(y.x, max(y.y, y.z));
  const d = 1 - NEUTRAL_START;
  // Above the start of compression: the peak that compresses to `newPeak`, and the desaturation weight it gave.
  const peak = float(d * d)
    .div(float(1).sub(newPeak))
    .sub(d)
    .add(NEUTRAL_START);
  const g = float(1).sub(
    float(1).div(peak.sub(newPeak).mul(NEUTRAL_DESATURATION).add(1))
  );
  const undesaturated = y
    .sub(vec3(newPeak.mul(g)))
    .div(float(1).sub(g).max(1e-4));
  const uncompressed = select(
    newPeak.lessThan(NEUTRAL_START),
    y,
    undesaturated.mul(peak.div(newPeak.max(1e-4)))
  );
  // The toe: below 0.08 the darkest channel `x` lost `x - 6.25 x^2` (leaving 6.25 x^2), above it 0.04.
  const low = min(uncompressed.x, min(uncompressed.y, uncompressed.z)).max(0);
  const x = low.div(6.25).sqrt();
  const offset = select(low.lessThan(0.04), x.sub(low), float(0.04));
  const contrasted = uncompressed.add(vec3(offset)).max(0);
  const saturated = pow(
    contrasted.div(CONTRAST_PIVOT).max(POW_FLOOR),
    vec3(float(1).div(contrast))
  ).mul(CONTRAST_PIVOT);
  const grey = dot(saturated, vec3(...LUMA));
  const linear = vec3(grey).add(
    saturated.sub(vec3(grey)).div(saturation.max(1e-3))
  );

  return linear.max(0).div(exposure.max(1e-4));
};

/** A linear-filtered, edge-clamped 32^3 RGBA8 table over a buffer. */
const gradeTexture = (data: Uint8Array) => {
  const texture = new Data3DTexture(
    data,
    GRADE_LUT_SIZE,
    GRADE_LUT_SIZE,
    GRADE_LUT_SIZE
  );

  texture.format = RGBAFormat;
  texture.type = UnsignedByteType;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.wrapR = ClampToEdgeWrapping;
  texture.generateMipmaps = false;

  return texture;
};

/**
 * The inverse of the mounted grade (T-517 Part G), one shared table: the liquid surfaces' colour nodes are built once
 * per level, before or after the grade mounts, so they read this table and {@link LIQUID_COMPENSATION}, which the
 * mounted grade bakes and switches; it frees the table's GPU copy when it is disposed (the next grade uploads it again).
 */
const INVERSE_DATA = new Uint8Array(GRADE_LUT_SIZE ** 3 * 4);
const INVERSE_TEXTURE = gradeTexture(INVERSE_DATA);
const INVERSE_NODE = texture3D(INVERSE_TEXTURE);

/** 1 while a Modern grade (and so the Modern output curve) is mounted: the liquid surfaces compensate; 0 otherwise. */
export const LIQUID_COMPENSATION = uniform(0);

/**
 * The display value the mounted grade turns into `encoded` (an sRGB triple in `[0, 1]`), from the shared inverse
 * table. A debug `.cube` override is not inverted.
 */
// spec: docs/modern-rendering/water.md#surface-colour-through-the-modern-output-t-517-part-g
export const invertGrade = (encoded: Node<'vec3'>): Node<'vec3'> => {
  const texel = encoded
    .clamp(0, 1)
    .mul((GRADE_LUT_SIZE - 1) / GRADE_LUT_SIZE)
    .add(0.5 / GRADE_LUT_SIZE);

  return INVERSE_NODE.sample(texel).rgb;
};

/** A custom debug `.cube` LUT override handed in by `tone-grade.ts`. */
export type CustomGradeLut = Readonly<{
  readonly size: number;
  readonly texture: Data3DTexture;
}>;

/**
 * Builds the shipped Modern per-map display LUT stage (`display` slot, after the sRGB encode). Owns one preallocated
 * 32x32x32 RGBA8 buffer and one `Data3DTexture` reused across map selects and lever edits (zero per-frame allocation).
 */
// spec: docs/adr/0051-modern-output-transform.md#amendment-2-t-517-2026-11-29-khronos-pbr-neutral-unclamped-hdr-and-per-map-procedural-grade
export const createModernGrade = () => {
  const data = new Uint8Array(GRADE_LUT_SIZE ** 3 * 4);
  const texture = gradeTexture(data);
  // T-517 Part G: the liquid surfaces pass through the inverse of this grade and of the curve while it is mounted.
  LIQUID_COMPENSATION.value = 1;

  const lutNode = texture3D(texture);
  /** The grade's strength this frame (0 while the grade is off). */
  const strengthNow = () =>
    gradeParams.enabled
      ? unit(activeLook.grade.strength * gradeParams.strength)
      : 0;
  const strength = uniform(gradeParams.strength).onFrameUpdate(strengthNow);
  // Preallocated scratch grade written in place only when `activeLook.version` or a `grade` lever moves.
  const effective = {
    contrast: 0,
    highlightTint: [0, 0, 0] as [number, number, number],
    saturation: 1,
    shadowTint: [0, 0, 0] as [number, number, number],
    strength: 1,
    whiteBalance: [1, 1, 1] as [number, number, number]
  };
  let bakedVersion = -1;
  let bakedContrast = Number.NaN;
  let bakedSaturation = Number.NaN;
  let bakedTint = Number.NaN;
  let bakedTintScale = Number.NaN;
  let bakedWarmth = Number.NaN;
  let bakedStrength = Number.NaN;
  let bakes = 0;
  let custom: CustomGradeLut | undefined;
  let activeTexture: Data3DTexture = texture;
  let activeSize = GRADE_LUT_SIZE;
  let gradeNode: ReturnType<typeof lut3D> | undefined;
  let disposed = false;

  /** Rebakes the reused 32^3 texture when the map look or a grade lever moved, and updates custom `.cube` binding. */
  const sync = () => {
    if (disposed) return;

    const p = gradeParams;
    const g = activeLook.grade;

    if (
      activeLook.version !== bakedVersion ||
      p.contrast !== bakedContrast ||
      p.saturation !== bakedSaturation ||
      p.tint !== bakedTint ||
      p.tintScale !== bakedTintScale ||
      p.warmth !== bakedWarmth ||
      strengthNow() !== bakedStrength
    ) {
      effective.contrast = g.contrast + p.contrast;
      effective.saturation = g.saturation * p.saturation;
      effective.strength = g.strength;
      effective.whiteBalance[0] = g.whiteBalance[0] + p.warmth;
      effective.whiteBalance[1] = g.whiteBalance[1] + p.tint;
      effective.whiteBalance[2] = g.whiteBalance[2] - p.warmth;
      effective.shadowTint[0] = g.shadowTint[0] * p.tintScale;
      effective.shadowTint[1] = g.shadowTint[1] * p.tintScale;
      effective.shadowTint[2] = g.shadowTint[2] * p.tintScale;
      effective.highlightTint[0] = g.highlightTint[0] * p.tintScale;
      effective.highlightTint[1] = g.highlightTint[1] * p.tintScale;
      effective.highlightTint[2] = g.highlightTint[2] * p.tintScale;
      bakeGradeInto(data, effective);
      texture.needsUpdate = true;
      bakeInverseGradeInto(INVERSE_DATA, effective, strengthNow());
      INVERSE_TEXTURE.needsUpdate = true;
      bakedStrength = strengthNow();
      bakedVersion = activeLook.version;
      bakedContrast = p.contrast;
      bakedSaturation = p.saturation;
      bakedTint = p.tint;
      bakedTintScale = p.tintScale;
      bakedWarmth = p.warmth;
      bakes += 1;
    }

    const chosen = p.lut === 'custom' ? custom : undefined;
    const nextTexture = chosen?.texture ?? texture;
    const nextSize = chosen?.size ?? GRADE_LUT_SIZE;

    if (nextTexture !== activeTexture || nextSize !== activeSize) {
      activeTexture = nextTexture;
      activeSize = nextSize;
      lutNode.value = nextTexture;
      if (gradeNode !== undefined) gradeNode.size.value = nextSize;
    }
  };

  sync();

  return {
    /** How many times the 32^3 table has been baked (for zero-rebake unit tests). */
    bakeCount: () => bakes,
    /** Raw 32^3 RGBA8 table buffer (for unit tests). */
    buffer: () => data,
    /** Frees the reused procedural 32^3 `Data3DTexture` (idempotent). */
    dispose: () => {
      if (!disposed) {
        disposed = true;
        gradeNode = undefined;
        texture.dispose();
        LIQUID_COMPENSATION.value = 0;
        INVERSE_TEXTURE.dispose();
      }
    },
    /** Live GPU resources owned by this grade (the procedural table and the shared inverse table while alive). */
    ownedResources: () => (disposed ? 0 : 1),
    /** Sets or clears a debug `.cube` override table (the caller owns and disposes the custom texture). */
    setCustom: (next: CustomGradeLut | undefined) => {
      custom = next;
      sync();
    },
    /** The `display`-slot pipeline stage (runs right after `output`, before `lens` at order 10). */
    stage: {
      /** Grades the displayed sRGB image through the active 32^3 table. */
      build: (previous: Node) => {
        sync();
        gradeNode = lut3D(previous, lutNode, activeSize, strength);

        return gradeNode;
      },
      enabled: true,
      id: 'grade',
      order: 0,
      slot: 'display' as const
    },
    sync,
    /** The reused procedural 3D texture (for unit tests). */
    texture: () => texture
  };
};
