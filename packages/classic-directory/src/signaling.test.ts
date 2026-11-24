// spec: docs/specs/networking/relay-protocol.md#signaling-and-ice-configuration-t-090
import { expect, test } from 'bun:test';

import {
  createSignalingHub,
  isSameOriginUpgrade,
  type SignalingSocket
} from './signaling.ts';

/** Creates an in-memory signaling socket recording sent frames and close status. */
const fakeSocket = () => {
  const sent: unknown[] = [];
  let closed: undefined | { code?: number; reason?: string };
  const socket: SignalingSocket = {
    /** Records socket closure. */
    close: (code, reason) => {
      closed = { code, reason };
    },
    /** Records parsed Nostr JSON frames. */
    send: (data) => {
      sent.push(JSON.parse(data));
    }
  };
  return {
    /** Returns the recorded close event, if any. */
    closed: () => closed,
    sent,
    socket
  };
};

test('signaling hub routes topic-matched events, replays recent handshakes, and honors CLOSE', () => {
  let clock = 1_000;
  const hub = createSignalingHub(() => clock);
  const host = fakeSocket();
  const guest = fakeSocket();

  expect(hub.connect(host.socket)).toBe(true);
  expect(hub.connect(guest.socket)).toBe(true);
  expect(hub.size()).toBe(2);

  hub.receive(
    host.socket,
    JSON.stringify(['REQ', 'sub-host', { '#x': ['room-topic-1'] }])
  );
  expect(host.sent).toEqual([['EOSE', 'sub-host']]);

  const offer = {
    content: 'sealed-sdp',
    id: 'evt-1',
    tags: [['x', 'room-topic-1']]
  };
  hub.receive(guest.socket, JSON.stringify(['EVENT', offer]));

  expect(guest.sent).toEqual([['OK', 'evt-1', true, '']]);
  expect(host.sent).toEqual([
    ['EOSE', 'sub-host'],
    ['EVENT', 'sub-host', offer]
  ]);

  // Late subscriber within 30 s receives buffered recent offer before EOSE.
  const late = fakeSocket();
  expect(hub.connect(late.socket)).toBe(true);
  hub.receive(
    late.socket,
    JSON.stringify(['REQ', 'sub-late', { '#x': ['room-topic-1'] }])
  );
  expect(late.sent).toEqual([
    ['EVENT', 'sub-late', offer],
    ['EOSE', 'sub-late']
  ]);

  // After 30 s TTL, expired events are not replayed.
  clock += 31_000;
  const afterExpiry = fakeSocket();
  expect(hub.connect(afterExpiry.socket)).toBe(true);
  hub.receive(
    afterExpiry.socket,
    JSON.stringify(['REQ', 'sub-exp', { '#x': ['room-topic-1'] }])
  );
  expect(afterExpiry.sent).toEqual([['EOSE', 'sub-exp']]);

  // CLOSE unsubscribes so subsequent events are not delivered.
  hub.receive(host.socket, JSON.stringify(['CLOSE', 'sub-host']));
  const answer = {
    content: 'sealed-answer',
    id: 'evt-2',
    tags: [['x', 'room-topic-1']]
  };
  hub.receive(guest.socket, JSON.stringify(['EVENT', answer]));
  expect(host.sent).toHaveLength(2);

  hub.disconnect(host.socket);
  hub.disconnect(guest.socket);
  hub.disconnect(late.socket);
  hub.disconnect(afterExpiry.socket);
  expect(hub.size()).toBe(0);
});

test('signaling hub closes sockets on malformed JSON or oversized payloads and validates same-origin upgrades', () => {
  const hub = createSignalingHub();
  const badJson = fakeSocket();
  hub.connect(badJson.socket);
  hub.receive(badJson.socket, '{not-json');
  expect(badJson.closed()?.code).toBe(1003);

  const oversized = fakeSocket();
  hub.connect(oversized.socket);
  hub.receive(oversized.socket, 'x'.repeat(40_000));
  expect(oversized.closed()?.code).toBe(1009);

  expect(
    isSameOriginUpgrade(
      new Request('https://botzin.example/classic-signaling', {
        headers: {
          origin: 'https://botzin.example',
          upgrade: 'websocket'
        }
      })
    )
  ).toBe(true);
  expect(
    isSameOriginUpgrade(
      new Request('https://botzin.example/classic-signaling', {
        headers: {
          origin: 'https://evil.example',
          upgrade: 'websocket'
        }
      })
    )
  ).toBe(false);
  expect(
    isSameOriginUpgrade(
      new Request('https://botzin.example/classic-signaling', {
        headers: { origin: 'https://botzin.example' }
      })
    )
  ).toBe(false);
});
