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

// T-516: the high-ping test knob drops a fraction of rollback frames and holds each for `lag` plus a uniform jitter.
test('the lag knob drops frames at the loss rate and holds each for lag plus jitter, so frames reorder', async () => {
  const hub = createMemoryHub();
  const received: number[] = [];
  // Draws in call order: frame 1 kept (0.9 >= loss) with jitter 0.75, frame 2 dropped (0.1 < loss), frame 3 kept
  // with jitter 0, so frame 3 (held 100 ms) overtakes frame 1 (held 130 ms).
  const draws = [0.9, 0.75, 0.1, 0.9, 0];
  const link = createNetLink({
    lagJitterMs: 40,
    lagLoss: 0.2,
    lagMs: 100,
    /** Ignores failures. */
    onFailure: () => undefined,
    /** Ignores the join. */
    onJoin: () => undefined,
    /** Ignores the leave. */
    onLeave: () => undefined,
    /** Records each delivered frame's first byte. */
    onMessage: (frame) => {
      received.push(frame[0] ?? -1);
    },
    /** The scripted random draws. */
    random: () => draws.shift() ?? 0,
    slot: 0,
    transport: hub.join('local')
  });
  const opponent = hub.join('opponent');

  await Promise.resolve();
  for (const id of [1, 2, 3]) {
    opponent.send('local', 'unreliable', Uint8Array.of(id));
  }
  await Bun.sleep(115);
  expect(received).toEqual([3]);
  await Bun.sleep(40);
  expect(received).toEqual([3, 1]);
  expect(link.stats()).toMatchObject({
    lagJitterMs: 40,
    lagLoss: 0.2,
    lagMs: 100,
    received: 3
  });

  await link.dispose();
  await opponent.close();
});
