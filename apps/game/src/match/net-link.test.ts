import { createMemoryHub } from '@botzin/transport/memory';
import { expect, test } from 'bun:test';

import { createNetLink } from './net-link.ts';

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
