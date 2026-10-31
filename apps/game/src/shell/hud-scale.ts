// The HUD scale rule (docs/specs/game/shell.md, "HUD scale"). Pure, so the unit test and the browser test state
// the same numbers. The canvas is never scaled; only the HUD root is, with CSS `zoom`.

/** The viewport the HUD is authored for, in CSS pixels; at this size the fitted scale is 1. */
export const DESIGN_SIZE = { height: 720, width: 1280 } as const;

/** Smallest and largest effective scale. */
export const SCALE_RANGE = { max: 3, min: 0.5 } as const;

/** Effective scales snap to this step, so `--unit x scale` lands on whole device pixels at common DPRs. */
export const SCALE_STEP = 0.25;

/** The user's own multiplier (HUD scale setting) moves in this step within these bounds. */
export const USER_SCALE = { max: 2, min: 0.5, step: 0.25 } as const;

/** Fits the design size inside a viewport: the smaller of the two axis ratios. */
export const fitScale = (cssWidth: number, cssHeight: number) =>
  Math.min(cssWidth / DESIGN_SIZE.width, cssHeight / DESIGN_SIZE.height);

/**
 * The CSS `zoom` of the HUD root: the fit scale times the user multiplier, rounded to {@link SCALE_STEP} and
 * clamped to {@link SCALE_RANGE}. A viewport with no area (before the first measurement) yields 1.
 */
export const hudScale = (cssWidth: number, cssHeight: number, user = 1) => {
  if (cssWidth <= 0 || cssHeight <= 0) {
    return 1;
  }

  const stepped =
    Math.round((fitScale(cssWidth, cssHeight) * user) / SCALE_STEP) *
    SCALE_STEP;

  return Math.min(SCALE_RANGE.max, Math.max(SCALE_RANGE.min, stepped));
};

/** Moves the user multiplier one step, staying inside its bounds. */
export const stepUserScale = (current: number, direction: -1 | 1) =>
  Math.min(
    USER_SCALE.max,
    Math.max(USER_SCALE.min, current + direction * USER_SCALE.step)
  );
