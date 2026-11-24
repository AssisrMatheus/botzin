import { createMemoryHub } from '@botzin/transport/memory';
import { expect, test } from 'bun:test';

import { createNetLink, STALE_OPPONENT_MS } from './net-link.ts';

test('reports a failed attempt while waiting but ignores it after a peer joins or the link closes', async () => {
  const hub = createMemoryHub();
  const base = hub.join('local');
  let listener: ((peer: string) => void) | undefined;
  let failures = 0;
  const link = createNetLink({
    /** Counts failed connection attempts. */
    onFailure: () => {
      failures += 1;
    },
    /** Ignores the connected peer. */
    onJoin: () => undefined,
    /** Ignores peer departures. */
    onLeave: () => undefined,
    /** Ignores test frames. */
    onMessage: () => undefined,
    transport: {
      ...base,
      /** Captures and unsubscribes the failure listener. */
      onConnectionFailed: (handler) => {
        listener = handler;
        return () => {
          listener = undefined;
        };
      }
    }
  });
  expect(failures).toBe(0);
  listener?.('first');
  expect(failures).toBe(1);
  const peer = hub.join('opponent');
  await Promise.resolve();
  listener?.('third');
  expect(failures).toBe(1);
  await link.dispose();
  expect(listener).toBeUndefined();
  await peer.close();
});

// spec: docs/specs/game/scenes/match.md#reconnecting
test('a new peer replaces a silent opponent (its reloaded page), and is ignored while the opponent is heard', async () => {
  const hub = createMemoryHub();
  const clock = { now: 0 };
  const events: string[] = [];
  const link = createNetLink({
    /** The test clock. */
    now: () => clock.now,
    /** Ignores failures. */
    onFailure: () => undefined,
    /** Records the join. */
    onJoin: ({ peer }) => {
      events.push('join ' + peer);
    },
    /** Records the leave. */
    onLeave: () => {
      events.push('leave');
    },
    /** Ignores frames. */
    onMessage: () => undefined,
    slot: 0,
    transport: hub.join('local')
  });
  const first = hub.join('first');

  await Promise.resolve();
  clock.now = STALE_OPPONENT_MS - 1;
  const early = hub.join('early');

  await Promise.resolve();
  expect(events).toEqual(['join first']);

  await early.close();
  clock.now = STALE_OPPONENT_MS + 1;
  const reloaded = hub.join('reloaded');

  await Promise.resolve();
  expect(events).toEqual(['join first', 'leave', 'join reloaded']);

  await link.dispose();
  await first.close();
  await reloaded.close();
});
