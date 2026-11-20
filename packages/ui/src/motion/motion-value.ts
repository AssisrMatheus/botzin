// spec: docs/specs/ui/hud.md#motion-values
// A value a HUD element shows, either at rest or moving between two known states (INV-UI-001: the UI tweens, it never
// extrapolates). The sim side never updates an element per frame: it reports a state (a number) or the start of a
// timed change with both of its ends and its duration (a `Motion`), and the element tweens on its own clock.

/** A timed change between two known states: from `from` to `to` over `duration` milliseconds. */
export type Motion = {
  /** Milliseconds; 0 or less lands on `to` at once. */
  readonly duration: number;
  readonly from: number;
  readonly to: number;
};

/** A value at rest (a number) or moving (a `Motion`). */
export type MotionValue = Motion | number;

/**
 * Whether a value is moving.
 * @param value the value
 * @returns true for a `Motion`
 */
export const isMotion = (value: MotionValue): value is Motion =>
  typeof value !== 'number';

/**
 * The state a value ends in: the number itself, or a motion's `to`.
 * @param value the value
 * @returns the end state
 */
export const restingValue = (value: MotionValue): number =>
  isMotion(value) ? value.to : value;

/**
 * The state a value starts from: the number itself, or a motion's `from`.
 * @param value the value
 * @returns the start state
 */
export const startingValue = (value: MotionValue): number =>
  isMotion(value) ? value.from : value;
