import { describe, expect, test } from 'bun:test';

import type { Versions } from '../../engine/versions/versions.ts';

import { foldActions } from '../../engine/store.ts';
import {
  initialMatchState,
  type MatchAction,
  type MatchEffect,
  matchReducer,
  type MatchState,
  selectHoldsRecord,
  selectIsRunning
} from './state.ts';

const VERSIONS: Versions = { assets: 'dev', client: 'dev', sim: 'dev' };

/** An `emit` for a transition that must emit nothing. */
const NO_EFFECT = () => {
  throw new Error('no effect expected');
};

/** Folds `actions` from the initial state of a room (or a local match). */
const play = (roomId: null | string, actions: readonly MatchAction[]) =>
  foldActions<MatchState, MatchAction, MatchEffect>(
    matchReducer,
    initialMatchState(roomId, VERSIONS),
    actions
  );

// spec: docs/specs/game/scenes/match.md#state
describe('initialMatchState', () => {
  test('a local match plays at once and holds no record', () => {
    const start = initialMatchState(null, VERSIONS);

    expect(start).toEqual({
      failure: null,
      net: 'local',
      phase: 'playing',
      roomId: null,
      versions: VERSIONS
    });
    expect(selectHoldsRecord(start)).toBe(false);
  });

  test('a networked match waits for its opponent', () => {
    expect(initialMatchState('room-1', VERSIONS).net).toBe('waiting');
    expect(initialMatchState('room-1', VERSIONS).roomId).toBe('room-1');
    expect(selectHoldsRecord(initialMatchState('room-1', VERSIONS))).toBe(
      false
    );
  });
});

// spec: docs/specs/release/versions.md#carrying-the-versions
describe('matchReducer: the active-match record', () => {
  test('the first join writes the record with the room id and the versions, and shows playing', () => {
    const { effects, state } = play('room-1', [
      { type: 'match/opponentJoined' }
    ]);

    expect(effects).toEqual([
      { roomId: 'room-1', type: 'writeActiveMatch', versions: VERSIONS },
      { status: 'playing', type: 'publishNet' }
    ]);
    expect(state.net).toBe('playing');
    expect(selectHoldsRecord(state)).toBe(true);
  });

  test('a join after a failed connection attempt starts the match too', () => {
    const { effects, state } = play('room-1', [
      { type: 'match/connectionFailed' },
      { type: 'match/opponentJoined' }
    ]);

    expect(state.net).toBe('playing');
    expect(effects.slice(1)).toEqual([
      { roomId: 'room-1', type: 'writeActiveMatch', versions: VERSIONS },
      { status: 'playing', type: 'publishNet' }
    ]);
  });

  test('a second join changes nothing: same state, no effect', () => {
    const first = play('room-1', [{ type: 'match/opponentJoined' }]);

    expect(
      matchReducer(first.state, { type: 'match/opponentJoined' }, NO_EFFECT)
    ).toBe(first.state);
  });

  test('a peer that leaves and comes back does not restart the match', () => {
    const left = play('room-1', [
      { type: 'match/opponentJoined' },
      { type: 'match/opponentLeft' }
    ]);

    expect(
      matchReducer(left.state, { type: 'match/opponentJoined' }, NO_EFFECT)
    ).toBe(left.state);
    expect(left.state.net).toBe('left');
    expect(selectHoldsRecord(left.state)).toBe(false);
  });

  test('a local match never writes a record and ignores a join', () => {
    const start = initialMatchState(null, VERSIONS);

    expect(
      matchReducer(start, { type: 'match/opponentJoined' }, NO_EFFECT)
    ).toBe(start);
  });

  test('the opponent leaving a running match shows left and clears the record', () => {
    const { effects, state } = play('room-1', [
      { type: 'match/opponentJoined' },
      { type: 'match/opponentLeft' }
    ]);

    expect(effects.slice(2)).toEqual([
      { status: 'left', type: 'publishNet' },
      { type: 'clearActiveMatch' }
    ]);
    expect(state.net).toBe('left');
    expect(selectHoldsRecord(state)).toBe(false);
  });

  test('a leave before any join changes nothing', () => {
    const start = initialMatchState('room-1', VERSIONS);

    expect(matchReducer(start, { type: 'match/opponentLeft' }, NO_EFFECT)).toBe(
      start
    );
  });

  test('the match being over clears the record once', () => {
    const { effects, state } = play('room-1', [
      { type: 'match/opponentJoined' },
      { type: 'match/over' },
      { type: 'match/over' }
    ]);

    expect(effects.slice(2)).toEqual([{ type: 'clearActiveMatch' }]);
    expect(state.phase).toBe('over');
    expect(selectHoldsRecord(state)).toBe(false);
    expect(selectIsRunning(state)).toBe(false);
  });

  test('a stop clears the record and keeps the failure', () => {
    const { effects, state } = play('room-1', [
      { type: 'match/opponentJoined' },
      { message: 'desync at tick 40', type: 'match/stopped' }
    ]);

    expect(effects.slice(2)).toEqual([{ type: 'clearActiveMatch' }]);
    expect(state.phase).toBe('stopped');
    expect(state.failure).toBe('desync at tick 40');
    expect(selectHoldsRecord(state)).toBe(false);
    expect(selectIsRunning(state)).toBe(false);
  });

  test('a match without a record emits no clear when it ends', () => {
    expect(play(null, [{ type: 'match/over' }]).effects).toEqual([]);
    expect(
      play('room-1', [{ message: 'sim error', type: 'match/stopped' }]).effects
    ).toEqual([]);
  });

  test('a join after the match is over shows playing but writes no record', () => {
    const { effects, state } = play('room-1', [
      { type: 'match/over' },
      { type: 'match/opponentJoined' }
    ]);

    expect(effects).toEqual([{ status: 'playing', type: 'publishNet' }]);
    expect(state.net).toBe('playing');
    expect(selectHoldsRecord(state)).toBe(false);
  });
});

// spec: docs/specs/game/scenes/match.md#state
describe('matchReducer: phases and the network status', () => {
  test('a failed connection shows while waiting, whatever the phase, and never once playing or local', () => {
    const waiting = play('room-1', [{ type: 'match/connectionFailed' }]);

    expect(waiting.state.net).toBe('failed');
    expect(waiting.effects).toEqual([{ status: 'failed', type: 'publishNet' }]);

    const stoppedWhileWaiting = play('room-1', [
      { message: 'sim error', type: 'match/stopped' },
      { type: 'match/connectionFailed' }
    ]);

    expect(stoppedWhileWaiting.state.net).toBe('failed');

    const playing = play('room-1', [{ type: 'match/opponentJoined' }]);

    expect(
      matchReducer(playing.state, { type: 'match/connectionFailed' }, NO_EFFECT)
    ).toBe(playing.state);

    const local = initialMatchState(null, VERSIONS);

    expect(
      matchReducer(local, { type: 'match/connectionFailed' }, NO_EFFECT)
    ).toBe(local);
  });

  test('a leave after the match stopped or ended still shows left, with no second clear', () => {
    for (const end of [
      { message: 'desync', type: 'match/stopped' },
      { type: 'match/over' }
    ] as const) {
      const { effects, state } = play('room-1', [
        { type: 'match/opponentJoined' },
        end,
        { type: 'match/opponentLeft' }
      ]);

      expect(effects.slice(2)).toEqual([
        { type: 'clearActiveMatch' },
        { status: 'left', type: 'publishNet' }
      ]);
      expect(state.net).toBe('left');
    }
  });

  test('over does not follow a stop, and a stop after over keeps the failure', () => {
    const stoppedFirst = play('room-1', [
      { message: 'sim error', type: 'match/stopped' },
      { type: 'match/over' }
    ]);

    expect(stoppedFirst.state.phase).toBe('stopped');

    const overFirst = play('room-1', [
      { type: 'match/over' },
      { message: 'late failure', type: 'match/stopped' }
    ]);

    expect(overFirst.state.phase).toBe('stopped');
    expect(overFirst.state.failure).toBe('late failure');
  });

  test('a later failure replaces the message; the same one returns the same state', () => {
    const first = play('room-1', [{ message: 'first', type: 'match/stopped' }]);
    const same = matchReducer(
      first.state,
      { message: 'first', type: 'match/stopped' },
      NO_EFFECT
    );
    const later = matchReducer(
      first.state,
      { message: 'second', type: 'match/stopped' },
      NO_EFFECT
    );

    expect(same).toBe(first.state);
    expect(later.failure).toBe('second');
    expect(later.phase).toBe('stopped');
  });

  test('a running match is running; the shared lifecycle actions return the same state', () => {
    const start = initialMatchState('room-1', VERSIONS);
    const lifecycle: readonly MatchAction[] = [
      { name: 'world', type: 'scene/bundleArrived' },
      { cause: 'offline', name: 'world', type: 'scene/bundleFailed' },
      { type: 'scene/leaveRequested' },
      { cause: 'offline', scene: 'menu', type: 'scene/navigationFailed' },
      { type: 'scene/ready' }
    ];

    expect(selectIsRunning(start)).toBe(true);

    for (const action of lifecycle) {
      expect(matchReducer(start, action, NO_EFFECT)).toBe(start);
    }
  });

  test('an action outside the union fails the exhaustive default', () => {
    const start = initialMatchState(null, VERSIONS);
    const next: unknown = matchReducer(
      start,
      // @ts-expect-error -- not a member of the union: the default returns it as `never`
      { type: 'match/unknown' },
      () => undefined
    );

    expect(next).toEqual({ type: 'match/unknown' });
  });

  test('every state survives a JSON round trip', () => {
    const states = [
      initialMatchState(null, VERSIONS),
      play('room-1', [{ type: 'match/opponentJoined' }]).state,
      play('room-1', [
        { type: 'match/opponentJoined' },
        { type: 'match/opponentLeft' }
      ]).state,
      play('room-1', [{ message: 'stop', type: 'match/stopped' }]).state,
      play('room-1', [{ type: 'match/over' }]).state
    ];

    for (const state of states) {
      expect(JSON.parse(JSON.stringify(state))).toEqual(state);
    }
  });
});

// spec: docs/specs/game/scenes/match.md#state
describe('matchReducer: the net status lifecycle (T-381)', () => {
  test('waiting, then playing at the join, then left at the leave, with each effect in its order', () => {
    const { effects, state } = play('room-1', [
      { type: 'match/opponentJoined' },
      { type: 'match/opponentLeft' }
    ]);

    expect(state.net).toBe('left');
    expect(effects).toEqual([
      { roomId: 'room-1', type: 'writeActiveMatch', versions: VERSIONS },
      { status: 'playing', type: 'publishNet' },
      { status: 'left', type: 'publishNet' },
      { type: 'clearActiveMatch' }
    ]);
  });

  test('failed while waiting publishes once and holds no record', () => {
    const { effects, state } = play('room-1', [
      { type: 'match/connectionFailed' },
      { type: 'match/connectionFailed' }
    ]);

    expect(state.net).toBe('failed');
    expect(effects).toEqual([{ status: 'failed', type: 'publishNet' }]);
    expect(selectHoldsRecord(state)).toBe(false);
  });

  test('over clears the record the join wrote, and nothing more', () => {
    const { effects, state } = play('room-1', [
      { type: 'match/opponentJoined' },
      { type: 'match/over' }
    ]);

    expect(state.phase).toBe('over');
    expect(effects.map((effect) => effect.type)).toEqual([
      'writeActiveMatch',
      'publishNet',
      'clearActiveMatch'
    ]);
  });

  test('a local room writes no record and publishes no status through any action', () => {
    const { effects } = play(null, [
      { type: 'match/opponentJoined' },
      { type: 'match/connectionFailed' },
      { type: 'match/opponentLeft' },
      { type: 'match/over' },
      { message: 'x', type: 'match/stopped' }
    ]);

    expect(effects).toEqual([]);
  });

  test('the reducer is pure: equal state and action give equal results and the input is untouched', () => {
    const start = initialMatchState('room-1', VERSIONS);
    const snapshot = JSON.stringify(start);
    const first: MatchEffect[] = [];
    const second: MatchEffect[] = [];
    const action: MatchAction = { type: 'match/opponentJoined' };

    const one = matchReducer(start, action, (effect) => first.push(effect));
    const two = matchReducer(start, action, (effect) => second.push(effect));

    expect(one).toEqual(two);
    expect(first).toEqual(second);
    expect(JSON.stringify(start)).toBe(snapshot);
  });
});

// spec: docs/specs/game/scenes/match.md#reconnecting
describe('matchReducer: reconnecting', () => {
  const JOINED: MatchAction = { type: 'match/opponentJoined' };
  const LOST: MatchAction = { type: 'match/connectionLost' };
  const BACK: MatchAction = { type: 'match/reconnected' };

  test('a lost link shows reconnecting and keeps the record; coming back shows playing and writes nothing again', () => {
    const lost = play('room-1', [JOINED, LOST]);

    expect(lost.state.net).toBe('reconnecting');
    expect(selectHoldsRecord(lost.state)).toBe(true);
    expect(selectIsRunning(lost.state)).toBe(true);
    expect(lost.effects.slice(2)).toEqual([
      { status: 'reconnecting', type: 'publishNet' }
    ]);

    const back = play('room-1', [JOINED, LOST, BACK]);

    expect(back.state.net).toBe('playing');
    expect(back.effects.slice(3)).toEqual([
      { status: 'playing', type: 'publishNet' }
    ]);
  });

  test('a loss before the join, after the match is over, or twice changes nothing', () => {
    expect(play('room-1', [LOST]).state.net).toBe('waiting');
    expect(
      play('room-1', [JOINED, { type: 'match/over' }, LOST]).state.net
    ).toBe('playing');
    expect(play('room-1', [JOINED, LOST, LOST]).effects).toHaveLength(3);
    expect(play('room-1', [JOINED, BACK]).effects).toHaveLength(2);
  });

  test('a peer gone for good while reconnecting shows left and forgets the record', () => {
    const { effects, state } = play('room-1', [
      JOINED,
      LOST,
      { type: 'match/opponentLeft' }
    ]);

    expect(state.net).toBe('left');
    expect(effects.slice(3)).toEqual([
      { status: 'left', type: 'publishNet' },
      { type: 'clearActiveMatch' }
    ]);
  });

  test('leaving on purpose forgets the match, also while reconnecting; a match already over forgets nothing again', () => {
    for (const before of [[JOINED], [JOINED, LOST]]) {
      const { effects, state } = play('room-1', [
        ...before,
        { type: 'match/abandoned' }
      ]);

      expect(effects.at(-1)).toEqual({ type: 'clearActiveMatch' });
      expect(selectHoldsRecord(state)).toBe(false);
    }

    expect(
      play('room-1', [
        JOINED,
        { type: 'match/over' },
        { type: 'match/abandoned' }
      ]).effects
    ).toHaveLength(3);
  });
});
