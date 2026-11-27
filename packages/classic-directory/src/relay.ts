// spec: docs/specs/networking/relay-protocol.md#transport-and-encoding
import { decode, encode } from '@botzin/codec/msgpack';

/** Minimal binary WebSocket surface shared by Cloudflare Workers and Node `ws` servers. */
export type RelaySocket = {
  readonly close: (code?: number, reason?: string) => void;
  readonly send: (data: Uint8Array) => void;
};

type PeerRecord = {
  readonly id: string;
  readonly roomKeyHex: string;
  readonly socket: RelaySocket;
};

type RoomRecord = {
  readonly auth: Uint8Array;
  readonly peers: Map<string, PeerRecord>;
};

const PROTOCOL_VERSION = 1;
const CLIENT_JOIN = 0;
const CLIENT_DATA = 1;
const SERVER_WELCOME = 0;
const SERVER_PEER_JOIN = 1;
const SERVER_PEER_LEAVE = 2;
const SERVER_DATA = 3;
const SERVER_ERROR = 4;

const MAX_MESSAGE_BYTES = 262_464;
const MAX_PAYLOAD_BYTES = 262_208;
/** Includes spectators in addition to the ten Classic player seats. */
const MAX_ROOM_MEMBERS = 32;
const MAX_ROOMS = 128;
const PEER_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/u;

/** Constant-time equality for 32-byte room auth tokens. */
const constantTimeEqual = (left: Uint8Array, right: Uint8Array): boolean => {
  if (left.byteLength !== right.byteLength) return false;
  let diff = 0;
  for (let index = 0; index < left.byteLength; index += 1) {
    diff |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return diff === 0;
};

/** Encodes a 32-byte room key hash as lowercase hex for map indexing. */
const toRoomKeyHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');

/** Coerces a binary WebSocket payload into a `Uint8Array` view. */
const toBytes = (raw: ArrayBuffer | Uint8Array): Uint8Array =>
  raw instanceof Uint8Array ? raw : new Uint8Array(raw);

/**
 * Creates a bounded MessagePack relay hub matching `docs/specs/networking/relay-protocol.md`
 * (INV-NET-003, INV-NET-004). Payloads are forwarded verbatim as opaque ciphertext.
 */
export const createRelayHub = () => {
  const rooms = new Map<string, RoomRecord>();
  const sockets = new Map<RelaySocket, PeerRecord>();

  /** Sends a protocol error frame and closes the offending socket. */
  const fail = (socket: RelaySocket, code: string) => {
    try {
      socket.send(encode([SERVER_ERROR, code]));
    } finally {
      socket.close(1008, code);
    }
  };

  /** Removes a peer from its room, notifying remaining peers and dropping empty rooms. */
  const disconnect = (socket: RelaySocket) => {
    const peer = sockets.get(socket);
    if (!peer) return;
    sockets.delete(socket);
    const room = rooms.get(peer.roomKeyHex);
    if (!room) return;
    room.peers.delete(peer.id);
    if (room.peers.size === 0) {
      rooms.delete(peer.roomKeyHex);
      return;
    }
    const notice = encode([SERVER_PEER_LEAVE, peer.id]);
    for (const member of room.peers.values()) {
      member.socket.send(notice);
    }
  };

  /** Admits a socket on its first `join` message. */
  const handleJoin = (socket: RelaySocket, frame: unknown[]) => {
    const [, version, roomKey, auth, id] = frame;
    if (
      version !== PROTOCOL_VERSION ||
      !(roomKey instanceof Uint8Array) ||
      roomKey.byteLength !== 32 ||
      !(auth instanceof Uint8Array) ||
      auth.byteLength !== 32 ||
      typeof id !== 'string' ||
      !PEER_ID_PATTERN.test(id)
    ) {
      fail(socket, 'bad-join');
      return;
    }

    const roomKeyHex = toRoomKeyHex(roomKey);
    let room = rooms.get(roomKeyHex);
    if (!room) {
      if (rooms.size >= MAX_ROOMS) {
        fail(socket, 'room-full');
        return;
      }
      room = { auth: new Uint8Array(auth), peers: new Map() };
      rooms.set(roomKeyHex, room);
    } else if (!constantTimeEqual(room.auth, auth)) {
      fail(socket, 'auth');
      return;
    }

    if (room.peers.has(id)) {
      fail(socket, 'id-taken');
      return;
    }

    if (room.peers.size >= MAX_ROOM_MEMBERS) {
      fail(socket, 'room-full');
      return;
    }

    const existingIds = [...room.peers.keys()];
    const record: PeerRecord = { id, roomKeyHex, socket };
    room.peers.set(id, record);
    sockets.set(socket, record);

    socket.send(encode([SERVER_WELCOME, existingIds]));
    const joined = encode([SERVER_PEER_JOIN, id]);
    for (const [peerId, member] of room.peers) {
      if (peerId !== id) {
        member.socket.send(joined);
      }
    }
  };

  /** Forwards one sealed `data` frame to its addressed peer in the same room. */
  const handleData = (peer: PeerRecord, frame: unknown[]) => {
    const [, to, channel, payload] = frame;
    if (
      typeof to !== 'string' ||
      (channel !== 0 && channel !== 1) ||
      !(payload instanceof Uint8Array) ||
      payload.byteLength > MAX_PAYLOAD_BYTES
    ) {
      fail(peer.socket, 'bad-join');
      disconnect(peer.socket);
      return;
    }

    const room = rooms.get(peer.roomKeyHex);
    const target = room?.peers.get(to);
    if (!target) return;

    target.socket.send(encode([SERVER_DATA, peer.id, channel, payload]));
  };

  /** Processes one binary MessagePack frame from a connected relay socket. */
  const receive = (
    socket: RelaySocket,
    raw: ArrayBuffer | string | Uint8Array
  ) => {
    if (typeof raw === 'string') {
      fail(socket, 'bad-join');
      disconnect(socket);
      return;
    }

    const bytes = toBytes(raw);
    if (bytes.byteLength > MAX_MESSAGE_BYTES) {
      socket.close(1009, 'Message too large');
      disconnect(socket);
      return;
    }

    const decoded = decode(bytes);
    if (!('ok' in decoded) || !Array.isArray(decoded.value)) {
      fail(socket, 'bad-join');
      disconnect(socket);
      return;
    }

    const frame = decoded.value as unknown[];
    const kind = frame[0];
    const existing = sockets.get(socket);

    if (!existing) {
      if (kind !== CLIENT_JOIN) {
        fail(socket, 'bad-join');
        return;
      }
      handleJoin(socket, frame);
      return;
    }

    if (kind !== CLIENT_DATA) {
      fail(socket, 'bad-join');
      disconnect(socket);
      return;
    }

    handleData(existing, frame);
  };

  /** Reports active room and peer counts for diagnostics and tests. */
  const stats = () => ({ peers: sockets.size, rooms: rooms.size });

  return { disconnect, receive, stats };
};
