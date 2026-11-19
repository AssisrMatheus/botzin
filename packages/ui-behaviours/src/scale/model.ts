/**
 * The UI scale: a base scale chosen by the caller (1 for CSS-pixel UI, the 4:3 frame fit for Classic, ADR 0035) times
 * the user's multiplier, clamped and optionally snapped to whole device pixels (odinlite's `hudLayout/hudScale.ts` and its
 * UI scaling spec, the port's `apps/game/src/shell/hud-scale.ts`, T-408). Pure.
 */

/** The effective scale's bounds. */
export type ScaleRange = { readonly max: number; readonly min: number };

/** The user multiplier's range and step: the seam a UI-scale setting will drive. */
export type UserScaleRange = {
  readonly max: number;
  readonly min: number;
  readonly step: number;
};

// spec: docs/specs/ui/behaviours.md#the-scale-model
/** The user multiplier's default range: 0.5 to 2 by 0.25, as the shell's A- and A+ buttons step it today. */
export const userScaleRange: UserScaleRange = { max: 2, min: 0.5, step: 0.25 };

// spec: docs/specs/ui/behaviours.md#the-scale-model
/** The effective scale's default bounds, as the shell's HUD scale today. */
export const scaleRange: ScaleRange = { max: 3, min: 0.5 };

/** A finite, positive number, or the fallback. */
const positive = (value: number, fallback: number): number =>
  Number.isFinite(value) && value > 0 ? value : fallback;

// spec: docs/specs/ui/behaviours.md#the-scale-model
/** Brings an untrusted multiplier onto the nearest step inside the range; anything not a finite number becomes 1. */
export const clampUserScale = (
  value: unknown,
  range: UserScaleRange = userScaleRange
): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 1;
  }

  const stepped = Math.round(value / range.step) * range.step;

  return Math.min(range.max, Math.max(range.min, stepped));
};

// spec: docs/specs/ui/behaviours.md#the-scale-model
/** Moves the multiplier one step up (1), down (-1) or back to 1 (0), staying inside the range. */
export const stepUserScale = (
  current: number,
  direction: -1 | 0 | 1,
  range: UserScaleRange = userScaleRange
): number =>
  direction === 0
    ? clampUserScale(1, range)
    : clampUserScale(current + direction * range.step, range);

/** What the effective scale is made of. */
export type ScaleInput = {
  /** The base scale: 1 for CSS-pixel UI, the frame fit for a fitted layer. Not positive and finite counts as 1. */
  readonly base: number;
  /** The bounds; defaults to {@link scaleRange}. */
  readonly range?: ScaleRange;
  /** The user multiplier, already clamped. Not positive and finite counts as 1. */
  readonly user: number;
};

// spec: docs/specs/ui/behaviours.md#the-scale-model
/** The effective UI scale, in CSS pixels per layer unit: base times user, clamped to the range. */
export const uiScale = ({
  base,
  range = scaleRange,
  user
}: ScaleInput): number =>
  Math.min(
    range.max,
    Math.max(range.min, positive(base, 1) * positive(user, 1))
  );

// spec: docs/specs/ui/behaviours.md#pixel-snapping
/**
 * Snaps a scale so one `unit` of the layer covers a whole number of device pixels at `dpr` (odinlite scaling.md,
 * "Fractional-scale pixel alignment"). A unit of 8 CSS px at scale 1.6 and DPR 1 covers 12.8 device pixels; snapped,
 * 13, so the scale becomes 1.625. Never below one device pixel per unit. Bad inputs leave the scale as it is.
 */
export const snapScale = (scale: number, dpr: number, unit: number): number => {
  if (
    !(scale > 0 && dpr > 0 && unit > 0) ||
    !Number.isFinite(scale * dpr * unit)
  ) {
    return scale;
  }

  const devicePixels = Math.max(1, Math.round(scale * dpr * unit));

  return devicePixels / (dpr * unit);
};

// spec: docs/specs/ui/behaviours.md#the-canvas-hud-seam
/** Device pixels one layer unit covers: what a canvas drawing UI at the same size as the DOM needs. */
export const devicePixelsPerUnit = (scale: number, dpr: number): number =>
  positive(scale, 1) * positive(dpr, 1);

// spec: docs/specs/ui/behaviours.md#the-scale-seam
/**
 * The scale accumulated on a layer, from its rendered width (`getBoundingClientRect().width`, scaled) over its layout
 * width (`offsetWidth`, unscaled). An unmeasured layer (zero width) counts as 1.
 */
export const accumulatedScale = (
  renderedWidth: number,
  layoutWidth: number
): number =>
  layoutWidth === 0 || !Number.isFinite(renderedWidth / layoutWidth)
    ? 1
    : renderedWidth / layoutWidth;
