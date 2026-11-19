/**
 * The second half of anchor hysteresis: a challenger must win several consecutive moves before the previewed
 * candidate changes (odinlite `HudWindow/index.tsx` `handlePointerMove`, T-407), lifted out of the handler so the
 * rule is a pure, tested step.
 */

import { isSamePairing, type Placement } from './model.ts';

/** The candidate a drag currently previews, and the challenger that is trying to replace it. */
export type CandidateTracker = {
  /** The previewed candidate, or null before the first move. */
  readonly candidate: null | Placement;
  /** Consecutive moves the pending challenger has won. */
  readonly moves: number;
  /** The challenger, or null when the latest move agreed with the candidate. */
  readonly pending: null | Placement;
};

/** A tracker at the start of a drag. */
export const idleTracker: CandidateTracker = {
  candidate: null,
  moves: 0,
  pending: null
};

// spec: docs/specs/ui/behaviours.md#anchor-resolution
/**
 * Feeds one move's winning placement to the tracker. The first move takes over at once; afterwards a different
 * pairing must win `holdMoves` moves in a row. A move that agrees with the candidate resets the challenger and
 * updates the candidate's offset.
 */
export const stepTracker = (
  tracker: CandidateTracker,
  placement: Placement,
  holdMoves: number
): CandidateTracker => {
  if (
    tracker.candidate !== null &&
    isSamePairing(placement, tracker.candidate)
  ) {
    return { candidate: placement, moves: 0, pending: null };
  }

  const moves =
    tracker.pending !== null && isSamePairing(placement, tracker.pending)
      ? tracker.moves + 1
      : 1;

  if (tracker.candidate !== null && moves < holdMoves) {
    return { candidate: tracker.candidate, moves, pending: placement };
  }

  return { candidate: placement, moves: 0, pending: null };
};
