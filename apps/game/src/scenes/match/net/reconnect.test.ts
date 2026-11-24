import { describe, expect, test } from 'bun:test';

import {
  createReconnect,
  RECONNECT_BACKOFF_MS,
  RECONNECT_GRACE_MS
} from './reconnect.ts';

/** The first backoff window. */
const FIRST = RECONNECT_BACKOFF_MS[0] ?? 0;

/** A schedule over hand-fired timers, recording every rebuild and give-up. */
const fixture = () => {
  const timers: { afterMs: number; cancelled: boolean; work: () => void }[] =
    [];
  const calls: string[] = [];
  const reconnect = createReconnect({
    /** No jitter: every delay is exact. */
    random: () => 0.5,
    /** Records a rebuild. */
    rebuild: (force) => {
      calls.push(force ? 'rebuild!' : 'rebuild');
    },
    /** A timer the test fires. */
    setTimer: (work, afterMs) => {
      const timer = { afterMs, cancelled: false, work };

      timers.push(timer);

      return () => {
        timer.cancelled = true;
      };
    }
  });

  /** The pending timers' delays. */
  const pending = () =>
    timers.filter((timer) => !timer.cancelled).map((timer) => timer.afterMs);

  /** Fires the pending timer of `afterMs` once. */
  const fire = (afterMs: number) => {
    const timer = timers.find(
      (candidate) => !candidate.cancelled && candidate.afterMs === afterMs
    );

    if (timer === undefined) throw new Error(`no timer of ${String(afterMs)}`);
    timer.cancelled = true;
    timer.work();
  };

  return { calls, fire, pending, reconnect };
};

// spec: docs/specs/game/scenes/match.md#reconnecting
describe('createReconnect', () => {
  test('relinking waits the grace period, then backs off, the last window repeating', () => {
    const run = fixture();

    run.reconnect.lost('relink');

    expect(run.pending()).toEqual([RECONNECT_GRACE_MS]);

    run.fire(RECONNECT_GRACE_MS);
    for (const window of RECONNECT_BACKOFF_MS) run.fire(window);
    run.fire(RECONNECT_BACKOFF_MS.at(-1) ?? 0);

    expect(run.calls).toEqual(
      Array.from({ length: RECONNECT_BACKOFF_MS.length + 2 }, () => 'rebuild')
    );
    expect(run.reconnect.attempts()).toBe(RECONNECT_BACKOFF_MS.length + 2);
  });

  test('waiting arms nothing, and a later relink loss escalates it once', () => {
    const run = fixture();

    run.reconnect.lost('wait');

    expect(run.pending()).toEqual([]);
    expect(run.reconnect.isActive()).toBe(true);

    run.reconnect.online();

    expect(run.calls).toEqual([]);

    run.reconnect.lost('relink');
    run.reconnect.lost('relink');

    expect(run.pending()).toEqual([RECONNECT_GRACE_MS]);
  });

  test('offline relinks at once, and online relinks again at once and restarts the backoff', () => {
    const run = fixture();

    run.reconnect.lost('now');
    run.fire(0);
    run.fire(FIRST);
    run.reconnect.online();

    // Going offline and coming online force the replacement; a backoff attempt does not.
    expect(run.calls).toEqual(['rebuild!', 'rebuild', 'rebuild!']);
    expect(run.reconnect.attempts()).toBe(1);
    expect(run.pending()).toContain(FIRST);
  });

  test('there is no deadline: attempts go on at the last window; stop cancels everything', () => {
    const run = fixture();
    const last = RECONNECT_BACKOFF_MS.at(-1) ?? 0;

    run.reconnect.lost('now');
    run.fire(0);
    for (const window of RECONNECT_BACKOFF_MS) run.fire(window);
    for (let round = 0; round < 50; round += 1) run.fire(last);

    expect(run.reconnect.isActive()).toBe(true);
    expect(run.pending()).toEqual([last]);

    run.reconnect.stop();
    run.reconnect.online();

    expect(run.pending()).toEqual([]);
    expect(run.reconnect.isActive()).toBe(false);
  });
});
