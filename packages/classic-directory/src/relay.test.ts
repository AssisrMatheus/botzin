// spec: docs/specs/networking/relay-protocol.md#transport-and-encoding
import { decode, encode } from '@botzin/codec/msgpack';
import { expect, test } from 'bun:test';

import { createRelayHub, type RelaySocket } from './relay.ts';

/** Creates an in-memory binary relay socket recording decoded MessagePack frames. */
const fakeRelaySocket = () => {
  const sent: unknown[] = [];
  let closed: undefined | { code?: number; reason?: string };
  const socket: RelaySocket = {
    /** Records socket closure. */
    close: (code, reason) => {
      closed = { code, reason };
    },
    /** Decodes and records each outbound MessagePack relay frame. */
    send: (data) => {
      const parsed = decode(data);
      if (parsed instanceof Error) throw parsed;
      sent.push(parsed.value);
    }
  };
  return {
    /** Returns the recorded close event, if any. */
    closed: () => closed,
    sent,
    socket
  };
};

test('relay hub admits two independent peers with matching auth, forwards sealed frames, and notifies leave', () => {
  const hub = createRelayHub();
  const host = fakeRelaySocket();
  const guest = fakeRelaySocket();
  const roomKey = new Uint8Array(32).fill(1);
  const auth = new Uint8Array(32).fill(2);
  const hostId = 'a'.repeat(32);
  const guestId = 'b'.repeat(32);

  hub.receive(host.socket, encode([0, 1, roomKey, auth, hostId]));
  expect(host.sent).toEqual([[0, []]]);

  hub.receive(guest.socket, encode([0, 1, roomKey, auth, guestId]));
  expect(guest.sent).toEqual([[0, [hostId]]]);
  expect(host.sent).toEqual([
    [0, []],
    [1, guestId]
  ]);
  expect(hub.stats()).toEqual({ peers: 2, rooms: 1 });

  const payload = new Uint8Array([9, 8, 7, 6]);
  hub.receive(host.socket, encode([1, guestId, 0, payload]));
  expect(guest.sent[1]).toEqual([3, hostId, 0, payload]);

  hub.disconnect(guest.socket);
  expect(host.sent[2]).toEqual([2, guestId]);
  expect(hub.stats()).toEqual({ peers: 1, rooms: 1 });

  hub.disconnect(host.socket);
  expect(hub.stats()).toEqual({ peers: 0, rooms: 0 });
});

test('relay hub rejects wrong auth token, duplicate peer id, and malformed joins', () => {
  const hub = createRelayHub();
  const host = fakeRelaySocket();
  const intruder = fakeRelaySocket();
  const duplicate = fakeRelaySocket();
  const bad = fakeRelaySocket();
  const roomKey = new Uint8Array(32).fill(5);
  const auth = new Uint8Array(32).fill(6);
  const wrongAuth = new Uint8Array(32).fill(7);
  const hostId = 'c'.repeat(32);

  hub.receive(host.socket, encode([0, 1, roomKey, auth, hostId]));
  expect(host.sent).toEqual([[0, []]]);

  hub.receive(
    intruder.socket,
    encode([0, 1, roomKey, wrongAuth, 'd'.repeat(32)])
  );
  expect(intruder.sent).toEqual([[4, 'auth']]);
  expect(intruder.closed()?.code).toBe(1008);

  hub.receive(duplicate.socket, encode([0, 1, roomKey, auth, hostId]));
  expect(duplicate.sent).toEqual([[4, 'id-taken']]);
  expect(duplicate.closed()?.code).toBe(1008);

  hub.receive(bad.socket, 'text-frame-rejected');
  expect(bad.sent).toEqual([[4, 'bad-join']]);
  expect(bad.closed()?.code).toBe(1008);

  hub.disconnect(host.socket);
  expect(hub.stats()).toEqual({ peers: 0, rooms: 0 });
});

// spec: docs/specs/networking/relay-protocol.md#transport-and-encoding
test('a full ten-player roster still has room for spectators up to the transport limit', () => {
  const hub = createRelayHub();
  const room = new Uint8Array(32);
  for (let index = 0; index <= 32; index++) {
    const member = fakeRelaySocket();
    const id = index.toString(16).padStart(32, '0');
    hub.receive(member.socket, encode([0, 1, room, room, id]));
    expect(member.closed()?.code).toBe(index === 32 ? 1008 : undefined);
  }
  expect(hub.stats().peers).toBe(32);
});
