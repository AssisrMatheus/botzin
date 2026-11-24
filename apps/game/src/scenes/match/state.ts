// The match scene's discrete state: its phase, the network status the panel shows, the failure that stopped it, the
// room's public id and the versions it was loaded with; whether this device holds the active-match record is derived.
// Pure: no three.js, no clock, no I/O. The net session's effect runner (`net/net-session.ts`, T-381) writes the record
// and publishes the status.

import type { SceneLifecycleAction } from '../../engine/scenes/scene-definition.ts';
import type { Versions } from '../../engine/versions/versions.ts';

/** Every way the match's state changes: its own actions and the shared lifecycle ones. */
// spec: docs/specs/game/engine/state.md#actions
export type MatchAction =
  | SceneLifecycleAction
  /** A failure stopped the match (a desync, a sim error): nothing advances after it. */
  | { readonly message: string; readonly type: 'match/stopped' }
  /** A connection attempt failed while the page still waited for an opponent. */
  | { readonly type: 'match/abandoned' }
  /** The opponent's peer joined and the rollback session started. */
  | { readonly type: 'match/connectionFailed' }
  /** The opponent's peer left for good (or never came back in time); its missing inputs are neutral from now on. */
  | { readonly type: 'match/connectionLost' }
  /** This device left the match on purpose (the leave command): it forgets the match. */
  | { readonly type: 'match/opponentJoined' }
  /** The link to a playing opponent was lost (a peer left, the device went offline): the match pauses to reconnect. */
  | { readonly type: 'match/opponentLeft' }
  /** Every lost peer is back on a link: the same rollback session resumes. */
  | { readonly type: 'match/over' }
  /** The simulation reported the match over. */
  | { readonly type: 'match/reconnected' };

/** What the match's reducer asks the impure side to do. Plain data, safe to run a moment later or not at all. */
// spec: docs/specs/game/engine/state.md#effects
export type MatchEffect =
  /** Remember the match on this device: the room id and the versions, never the secret (INV-NET-003). */
  | {
      readonly roomId: string;
      readonly type: 'writeActiveMatch';
      readonly versions: Versions;
    }
  /** Publish the network status to the shell's network panel. */
  | { readonly status: MatchNetStatus; readonly type: 'publishNet' }
  /** Forget the match on this device: it is over, stopped or abandoned. */
  | { readonly type: 'clearActiveMatch' };

/**
 * The rollback session's status as the network panel shows it: `local` for a hot-seat match, else `waiting` until the
 * other peer joins, `failed` when a connection attempt fails meanwhile, `playing`, `reconnecting` while a lost link
 * is being re-established (the match is paused), then `left` when the peer departs for good.
 */
export type MatchNetStatus =
  'failed' | 'left' | 'local' | 'playing' | 'reconnecting' | 'waiting';

/** `playing` until the simulation ends the match (`over`) or a failure stops it (`stopped`). */
export type MatchPhase = 'over' | 'playing' | 'stopped';

/** The match's state. */
// spec: docs/specs/game/scenes/match.md#state
export type MatchState = {
  /** The message of the failure that stopped the match, or null. */
  readonly failure: null | string;
  readonly net: MatchNetStatus;
  readonly phase: MatchPhase;
  /** The room's public id, or null for a local match. Never the secret (INV-NET-003). */
  readonly roomId: null | string;
  /** The versions the scene was loaded with; the ones it passes on when it navigates. */
  readonly versions: Versions;
};

/** The match before its first tick: a local match plays at once, a networked one waits for its opponent. */
// spec: docs/specs/game/scenes/match.md#state
export const initialMatchState = (
  roomId: null | string,
  versions: Versions
): MatchState => ({
  failure: null,
  net: roomId === null ? 'local' : 'waiting',
  phase: 'playing',
  roomId,
  versions
});

/** Whether the match still advances: it is neither over nor stopped. */
export const selectIsRunning = (state: MatchState): boolean =>
  state.phase === 'playing';

/**
 * Whether this device holds the match's active-match record: from the opponent's join until the match is over or
 * stopped, the opponent leaves for good or this device leaves on purpose. A lost link being re-established keeps it,
 * so a reload or a new tab can reopen the same match. Derived, so it is not a field (state.md, "State is plain data",
 * rule 3).
 */
// spec: docs/specs/release/versions.md#carrying-the-versions
export const selectHoldsRecord = (state: MatchState): boolean =>
  (state.net === 'playing' || state.net === 'reconnecting') &&
  state.phase === 'playing';

/** Emits the clear when `next` no longer holds the record `state` held; returns `next`. */
const leavingRecord = (
  state: MatchState,
  next: MatchState,
  emit: (effect: MatchEffect) => void
): MatchState => {
  if (selectHoldsRecord(state) && !selectHoldsRecord(next)) {
    emit({ type: 'clearActiveMatch' });
  }

  return next;
};

/** A failed connection attempt shows only while the page still waits for its opponent. */
export const connectionFailed = (
  state: MatchState,
  emit: (effect: MatchEffect) => void
): MatchState => {
  if (state.net !== 'waiting') {
    return state;
  }

  emit({ status: 'failed', type: 'publishNet' });

  return { ...state, net: 'failed' };
};

/**
 * The opponent's first join starts the rollback session: the panel shows `playing` and, while the match still runs,
 * the device remembers it, so a new tab or a reload opens the client it requires (versions.md, "Carrying the
 * versions"). A peer that leaves and comes back, or joins twice, does not restart the match: nothing changes.
 */
// spec: docs/specs/release/versions.md#carrying-the-versions
export const opponentJoined = (
  state: MatchState,
  emit: (effect: MatchEffect) => void
): MatchState => {
  if (
    state.roomId === null ||
    (state.net !== 'waiting' && state.net !== 'failed')
  ) {
    return state;
  }

  const next: MatchState = { ...state, net: 'playing' };

  if (selectHoldsRecord(next)) {
    emit({
      roomId: state.roomId,
      type: 'writeActiveMatch',
      versions: state.versions
    });
  }

  emit({ status: 'playing', type: 'publishNet' });

  return next;
};

/**
 * The opponent left a session that was playing or reconnecting for good: the panel shows `left`, also after the match
 * is over or stopped, and the device forgets a match it still remembered (nothing is left to rejoin).
 */
// spec: docs/specs/release/versions.md#carrying-the-versions
export const opponentLeft = (
  state: MatchState,
  emit: (effect: MatchEffect) => void
): MatchState => {
  if (state.net !== 'playing' && state.net !== 'reconnecting') {
    return state;
  }

  emit({ status: 'left', type: 'publishNet' });

  return leavingRecord(state, { ...state, net: 'left' }, emit);
};

/**
 * The link of a running match was lost: the panel shows `reconnecting` and the match pauses. The device keeps the
 * active-match record, since the same match resumes once the link is back. A match that is over or stopped, or that
 * never started, has nothing to resume.
 */
// spec: docs/specs/game/scenes/match.md#reconnecting
export const connectionLost = (
  state: MatchState,
  emit: (effect: MatchEffect) => void
): MatchState => {
  if (state.net !== 'playing' || state.phase !== 'playing') {
    return state;
  }

  emit({ status: 'reconnecting', type: 'publishNet' });

  return { ...state, net: 'reconnecting' };
};

/** The lost link is back: the same match plays on (no new ready vote, no new match). */
// spec: docs/specs/game/scenes/match.md#reconnecting
export const reconnected = (
  state: MatchState,
  emit: (effect: MatchEffect) => void
): MatchState => {
  if (state.net !== 'reconnecting') {
    return state;
  }

  emit({ status: 'playing', type: 'publishNet' });

  return { ...state, net: 'playing' };
};

/** This device left on purpose: it forgets the match, which it will not reopen. */
// spec: docs/specs/release/versions.md#carrying-the-versions
export const abandoned = (
  state: MatchState,
  emit: (effect: MatchEffect) => void
): MatchState =>
  state.phase === 'playing'
    ? leavingRecord(state, { ...state, phase: 'over' }, emit)
    : state;

/** The match is over: the device no longer has an active match to reopen. */
// spec: docs/specs/release/versions.md#carrying-the-versions
export const over = (
  state: MatchState,
  emit: (effect: MatchEffect) => void
): MatchState =>
  state.phase === 'playing'
    ? leavingRecord(state, { ...state, phase: 'over' }, emit)
    : state;

/**
 * A stopped match cannot be rejoined: the device forgets it. A later failure replaces the message shown, as each
 * `stop` of the match does today.
 */
// spec: docs/specs/release/versions.md#carrying-the-versions
export const stopped = (
  state: MatchState,
  message: string,
  emit: (effect: MatchEffect) => void
): MatchState =>
  state.phase === 'stopped' && state.failure === message
    ? state
    : leavingRecord(
        state,
        { ...state, failure: message, phase: 'stopped' },
        emit
      );

/** The match's reducer. */
// spec: docs/specs/game/engine/state.md#the-reducer
export const matchReducer = (
  state: MatchState,
  action: MatchAction,
  emit: (effect: MatchEffect) => void
): MatchState => {
  switch (action.type) {
    case 'match/abandoned': {
      return abandoned(state, emit);
    }
    case 'match/connectionFailed': {
      return connectionFailed(state, emit);
    }
    case 'match/connectionLost': {
      return connectionLost(state, emit);
    }
    case 'match/opponentJoined': {
      return opponentJoined(state, emit);
    }
    case 'match/opponentLeft': {
      return opponentLeft(state, emit);
    }
    case 'match/over': {
      return over(state, emit);
    }
    case 'match/reconnected': {
      return reconnected(state, emit);
    }
    case 'match/stopped': {
      return stopped(state, action.message, emit);
    }
    // The shared lifecycle actions change nothing the match keeps: its assets come from the dev routes until T-389,
    // and it never navigates away by itself.
    case 'scene/bundleArrived':
    case 'scene/bundleFailed':
    case 'scene/leaveRequested':
    case 'scene/navigationFailed':
    case 'scene/ready': {
      return state;
    }
    default: {
      const unhandled: never = action;

      return unhandled;
    }
  }
};
