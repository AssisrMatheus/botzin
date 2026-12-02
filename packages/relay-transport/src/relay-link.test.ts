import { expect, test } from 'bun:test';

import { relayFrames } from './relay-link.ts';
import { relayQueues } from './relay-queues.ts';

// spec: docs/specs/networking/relay-protocol.md#transport-and-encoding
test('length-prefixed stream survives fragmented headers, coalesced messages and split payloads', () => {
  const frames: Uint8Array[] = [];
  const accept = relayFrames((frame) => frames.push(frame));
  accept(Uint8Array.of(0, 0));
  accept(Uint8Array.of(0, 2, 1));
  accept(Uint8Array.of(2, 0, 0, 0, 1, 3, 0));
  expect(frames).toEqual([Uint8Array.of(1, 2), Uint8Array.of(3)]);
  expect(() => {
    accept(Uint8Array.of(255, 255, 255));
  }).toThrow();
});

test('a blocked reliable writer leaves datagrams independent and has a bounded drain', async () => {
  const queues = relayQueues();
  const blocked = Promise.withResolvers<undefined>();
  const delivered = Promise.withResolvers<undefined>();
  queues.send(
    'reliable',
    24,
    () => blocked.promise,
    () => undefined
  );
  queues.send(
    'unreliable',
    4,
    () => {
      delivered.resolve(undefined);
      return Promise.resolve();
    },
    () => undefined
  );
  await delivered.promise;
  await queues.drain(5);
  expect(queues.bytes.reliable).toBe(24);
  expect(queues.bytes.unreliable).toBe(0);
  blocked.resolve(undefined);
  await queues.drain(100);
  expect(queues.bytes.reliable).toBe(0);
});
