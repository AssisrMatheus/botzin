/**
 * What a key press on a focused window asks for (odinlite `hudLayout/windowKeyboard.ts`, T-407). Pure, so the chord
 * table is tested without a browser; the binding only guards the event and dispatches the result.
 */

import { type Offset, type Placement } from '../anchor/model.ts';

/** The part of a keyboard event the chord table reads. */
export type KeyChord = {
  readonly altKey: boolean;
  readonly key: string;
  readonly shiftKey: boolean;
};

// spec: docs/specs/ui/behaviours.md#keyboard
/** Nudge distances, in the layer's units: Arrow moves one, Shift+Arrow ten. */
export const nudgeSteps = { coarse: 10, fine: 1 } as const;

/** Unit deltas per arrow key. */
const arrowDeltas: Readonly<Partial<Record<string, Offset>>> = {
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1]
};

// spec: docs/specs/ui/behaviours.md#keyboard
/**
 * The nudge a chord asks for, or null when nothing is bound. Alt+Arrow is left unbound: odinlite gives it to the
 * placement list, which the HUD components add (T-407 notes).
 */
export const nudgeOf = (chord: KeyChord): null | Offset => {
  const unit = arrowDeltas[chord.key];

  if (unit === undefined || chord.altKey) {
    return null;
  }

  const step = chord.shiftKey ? nudgeSteps.coarse : nudgeSteps.fine;

  return [unit[0] * step, unit[1] * step];
};

// spec: docs/specs/ui/behaviours.md#keyboard
/** Moves a placement's residual offset and nothing else, so nudging a docked window slides it along its dock. */
export const nudgePlacement = (
  placement: Placement,
  delta: Offset
): Placement => ({
  ...placement,
  offset: [placement.offset[0] + delta[0], placement.offset[1] + delta[1]]
});
