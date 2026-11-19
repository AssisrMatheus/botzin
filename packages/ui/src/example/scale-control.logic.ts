// spec: docs/specs/ui/components.md#the-example
// The example's one rule, pure: a step moves the value by `step`, kept inside the range and on the step grid (so
// repeated presses never drift by floating-point error).

/**
 * The value after one step.
 * @param value the current value
 * @param delta the signed step
 * @param min the lowest value
 * @param max the highest value
 * @returns the stepped value, clamped and rounded to 1/1000
 */
export const stepValue = (
  value: number,
  delta: number,
  min: number,
  max: number
): number => {
  const next = Math.round((value + delta) * 1000) / 1000;
  return Math.min(max, Math.max(min, next));
};
