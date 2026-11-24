import { decode, encode } from '@botzin/codec/msgpack';
import {
  type ChatLine,
  type DirectorySnapshot,
  isRoomMode,
  isRoomProfile,
  type RoomMode,
  roomModeOf,
  type RoomProfile,
  type RoomSettings,
  toHex
} from '@botzin/transport/classic-room';

import { type Guest, guestRequest } from './contacts.ts';
import { guestId } from './guest-id.ts';
import { guestName } from './nickname.ts';

/** Slots 0–3 retain original channel histories. Slot 4 holds global lobby chat. */
export type Channels = ChatLine[][];
/** Stored on the directory shard. Match key material stays with the peers. */
export type Room = {
  id: string;
  launch: null | string;
  /** A room-wide transport choice retained through rematches. */
  managedRelay?: true;
  messages: ChatLine[];
  /** Immutable play mode; omitted on older stored normal rooms. */
  mode?: RoomMode;
  name: string;
  players: Member[];
  settings: RoomSettings;
  verifier: string;
  versions: string;
};
/** The bounded shard can be committed in one Durable Object transaction. */
export type Rooms = Room[];
/** A request after MessagePack decoding. */
type Fields = Record<string, unknown>;
/** One admission, with a private bearer token scoped to this directory room. */
type Member = RoomProfile & {
  nickname: string;
  publicKey: string;
  ready: boolean;
  returned: boolean;
  seen: number;
  session?: string;
  token: string;
};

/** Rejects malformed input without echoing credentials. */
const invalid = (): never => {
  throw new Error('Invalid directory request');
};
/** Reads a bounded user-visible label. */
const label = (value: unknown, max: number) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max
    ? value.trim()
    : invalid();
/** Reads an opaque fixed-length hex value. */
const hex = (value: unknown, length: number) =>
  typeof value === 'string' &&
  value.length === length &&
  /^[0-9a-f]+$/u.test(value)
    ? value
    : invalid();
/** Reads an optional room mode on creation, defaulting older or unspecified requests to normal. */
const modeOf = (raw: unknown): RoomMode =>
  raw === undefined ? 'normal' : isRoomMode(raw) ? raw : invalid();
/** Reads settings from the host's request. */
const settingsOf = (raw: unknown): RoomSettings => {
  const value = raw as null | (RoomSettings & { mode?: unknown });
  if (
    !value ||
    value.mode !== undefined ||
    ![1, 2, 3, 888].includes(value.channel) ||
    ![1, 2].includes(value.bots) ||
    ![15, 18, 21].includes(value.turnSeconds) ||
    typeof value.wind !== 'boolean' ||
    typeof value.map !== 'string' ||
    !/^\w{1,64}$/u.test(value.map)
  )
    return invalid();
  return {
    bots: value.bots,
    channel: value.channel,
    map: value.map,
    turnSeconds: value.turnSeconds,
    wind: value.wind
  };
};
/** Reads an optional session hash used to enforce a single active room per browser session. */
const sessionOf = (value: unknown): string | undefined => {
  if (value === undefined) return undefined;
  return typeof value === 'string' &&
    value.length >= 32 &&
    value.length <= 64 &&
    /^[0-9a-f]+$/u.test(value)
    ? value
    : invalid();
};
/** Whether a seated member is the candidate's identity or browser session. */
const sameSeat = (member: Member, candidate: Member) =>
  member.token === candidate.token ||
  member.publicKey === candidate.publicKey ||
  (candidate.session !== undefined && member.session === candidate.session);
/** Checks whether a member identity or browser session is already seated in any active room. */
const hasActiveSeat = (rooms: Rooms, candidate: Member): boolean =>
  rooms.some((room) =>
    room.players.some((member) => sameSeat(member, candidate))
  );
/**
 * Releases the candidate's seats in rooms of another release before it seats itself under `versions`. A room is found
 * only under its own release, so a client of this release can never resume or leave such a seat, and the client drops
 * its stored membership on `Room expired`; without this, a profile with a reserved seat from before an upgrade would be
 * refused every room for good. A released host closes its room; a released guest leaves it as `leave` does.
 */
// spec: docs/specs/networking/classic-directory.md
const releaseOtherReleaseSeats = (
  rooms: Rooms,
  candidate: Member,
  versions: string
) => {
  for (let index = rooms.length - 1; index >= 0; index--) {
    const room = rooms[index];
    if (!room || room.versions === versions) continue;
    const at = room.players.findIndex((member) => sameSeat(member, candidate));
    if (at < 0) continue;
    if (at === 0) {
      rooms.splice(index, 1);
      continue;
    }
    room.players.splice(at, 1);
    room.launch = null;
    for (const player of room.players) {
      player.ready = false;
      player.returned = false;
    }
  }
};
/** Admits one peer with a browser-generated bearer and ECDH public key. */
const memberOf = (
  fields: Fields,
  now: number,
  team: number,
  settings: RoomSettings
): Member => {
  const session = sessionOf(fields.session);
  return {
    ...(fields.profile === undefined
      ? {
          botDef: settings.channel === 888 ? 'BotG201Shape' : 'Bot01Shape',
          items: settings.channel === 888 ? ['AssaultPistol'] : ['SingleCannon']
        }
      : isRoomProfile(fields.profile)
        ? {
            botDef: fields.profile.botDef,
            items: fields.profile.items
          }
        : invalid()),
    nickname: guestName(fields.nickname) ?? invalid(),
    publicKey: hex(fields.publicKey, 130),
    ready: false,
    returned: false,
    seen: now,
    ...(session === undefined ? {} : { session }),
    team,
    token: hex(fields.token, 64)
  };
};
/** The member-only snapshot omits admission credentials. */
const snapshot = (room: Room, self: Member): DirectorySnapshot => ({
  ...(room.managedRelay ? { managedRelay: true } : {}),
  host: room.players[0] === self,
  id: room.id,
  launch: self.returned ? null : room.launch,
  messages: room.messages,
  mode: roomModeOf(room.mode),
  name: room.name,
  players: room.players.map(
    ({ botDef, items, nickname, publicKey, ready, team }) => ({
      botDef,
      items,
      nickname,
      publicKey,
      ready,
      team
    })
  ),
  settings: room.settings
});
/** Keeps the latest twenty lines of guest chat in each room or public channel. */
const appendLine = (lines: ChatLine[], nickname: string, text: unknown) => {
  lines.push({ id: crypto.randomUUID(), nickname, text: label(text, 240) });
  if (lines.length > 20) lines.shift();
};
/** A host's last heartbeat controls public discovery and the directory's hot storage set. */
export const roomPresent = (room: Room, now: number) =>
  (room.players.at(0)?.seen ?? 0) >= now - 90_000;

/** Runs one directory operation atomically against a bounded shard. */
const dispatch = (
  rooms: Rooms,
  fields: Fields,
  now: number,
  channels: ChatLine[][],
  guests: Guest[]
) => {
  const version = fields.versions as Fields | null;
  if (!version) return invalid();
  const versions = JSON.stringify(
    ['client', 'assets', 'sim'].map((key) => label(version[key], 128))
  );
  if (typeof fields.op === 'string' && fields.op.startsWith('buddy'))
    return guestRequest(guests, fields, versions, now);
  for (let index = rooms.length - 1; index >= 0; index--) {
    const room = rooms[index];
    if (!room) continue;
    const cutoff = now - (room.launch ? 8 * 60 * 60_000 : 90_000);
    const host = room.players[0];
    if (!host || (!host.session && host.seen < cutoff)) rooms.splice(index, 1);
    else
      room.players = room.players.filter(
        (member) => member.session !== undefined || member.seen >= cutoff
      );
  }
  const global = fields.op === 'globalMessages' || fields.op === 'globalSay';
  if (global || fields.op === 'channelMessages' || fields.op === 'channelSay') {
    const index = global ? 4 : [1, 2, 3, 888].indexOf(Number(fields.channel));
    if (index < 0) return invalid();
    const lines = (channels[index] ??= []);
    if (fields.op === 'channelSay' || fields.op === 'globalSay')
      appendLine(lines, guestName(fields.nickname) ?? invalid(), fields.text);
    return lines;
  }
  if (fields.op === 'list')
    return rooms
      .filter(
        (room) =>
          roomPresent(room, now) &&
          room.versions === versions &&
          room.settings.channel === fields.channel &&
          !room.launch
      )
      .map(({ id, mode, name, players, settings, verifier }) => ({
        channel: settings.channel,
        count: players.length,
        id,
        locked: verifier !== '',
        mode: roomModeOf(mode),
        name,
        settings
      }));
  const id = hex(fields.id, 32);
  if (fields.op === 'create') {
    if (
      rooms.filter((room) => roomPresent(room, now)).length >= 48 ||
      rooms.some((room) => room.id === id)
    )
      throw new Error('Room unavailable');
    const name = label(fields.name, 64);
    if (name.length < 2) return invalid();
    const mode = modeOf(fields.mode);
    const settings = settingsOf(fields.settings);
    const self = memberOf(fields, now, 1, settings);
    releaseOtherReleaseSeats(rooms, self, versions);
    if (hasActiveSeat(rooms, self)) throw new Error('Leave current room first');
    const room: Room = {
      ...(fields.managedRelay === true ? { managedRelay: true } : {}),
      id,
      launch: null,
      messages: [],
      mode,
      name,
      players: [self],
      settings,
      verifier: fields.verifier === '' ? '' : hex(fields.verifier, 64),
      versions
    };
    rooms.push(room);
    return snapshot(room, self);
  }
  const room = rooms.find(
    (entry) => entry.id === id && entry.versions === versions
  );
  if (!room) throw new Error('Room expired');
  if (fields.op === 'join') {
    if (fields.mode !== undefined) {
      if (!isRoomMode(fields.mode)) return invalid();
      if (fields.mode !== roomModeOf(room.mode))
        throw new Error('Admission refused');
    }
    if (
      room.launch ||
      room.players.length >= 2 ||
      fields.verifier !== room.verifier
    )
      throw new Error('Admission refused');
    const self = memberOf(
      fields,
      now,
      room.players[0]?.team === 2 ? 1 : 2,
      room.settings
    );
    if (
      room.players.some(
        (member) =>
          member.token === self.token || member.publicKey === self.publicKey
      )
    )
      return invalid();
    releaseOtherReleaseSeats(rooms, self, versions);
    if (hasActiveSeat(rooms, self)) throw new Error('Leave current room first');
    room.players.push(self);
    return snapshot(room, self);
  }
  const self = room.players.find((member) => member.token === fields.token);
  if (!self) throw new Error('Membership expired');
  self.seen = now;
  const host = self === room.players[0];
  switch (fields.op) {
    case 'kick':
      if (!host || room.launch || room.players.length !== 2)
        throw new Error(
          'Only the room host can remove the other waiting player'
        );
      room.players.pop();
      self.ready = false;
      break;
    case 'leave':
      if (host) rooms.splice(rooms.indexOf(room), 1);
      else {
        room.players.splice(room.players.indexOf(self), 1);
        room.launch = null;
        for (const player of room.players) {
          player.ready = false;
          player.returned = false;
        }
      }
      return null;
    case 'poll':
      break;
    case 'profile':
      if (room.launch || self.ready || !isRoomProfile(fields.profile))
        return invalid();
      self.team = fields.profile.team;
      self.botDef = fields.profile.botDef;
      self.items = fields.profile.items;
      break;
    case 'ready':
      if (room.launch || typeof fields.ready !== 'boolean') return invalid();
      if (
        fields.mode !== undefined &&
        (!isRoomMode(fields.mode) || fields.mode !== roomModeOf(room.mode))
      )
        return invalid();
      if (
        fields.ready &&
        JSON.stringify(settingsOf(fields.settings)) !==
          JSON.stringify(settingsOf(room.settings))
      )
        throw new Error('Room settings changed. Review them before readying');
      self.ready = fields.ready;
      break;
    case 'rematch':
      if (room.launch && fields.launch === room.launch) {
        room.launch = null;
        for (const player of room.players) {
          player.ready = false;
          player.returned = false;
        }
      }
      break;
    case 'rename': {
      const name = guestName(fields.nickname);
      if (!name || room.launch) return invalid();
      if (self.nickname !== name) {
        self.nickname = name;
        for (const member of room.players) member.ready = false;
      }
      break;
    }
    case 'say':
      appendLine(room.messages, self.nickname, fields.text);
      break;
    case 'settings':
      if (!host || room.launch || fields.mode !== undefined) return invalid();
      room.settings = settingsOf(fields.settings);
      for (const member of room.players) member.ready = false;
      break;
    case 'start':
      if (
        !host ||
        room.launch ||
        room.players.length !== 2 ||
        room.players.some((member) => !member.ready)
      )
        throw new Error('Both players must be ready');
      if (room.players[0]?.team === room.players[1]?.team)
        throw new Error('Choose opposing teams');
      room.launch = toHex(crypto.getRandomValues(new Uint8Array(16)).buffer);
      break;
    default:
      return invalid();
  }
  return snapshot(room, self);
};
/** A transactional persistence adapter, or the in-memory development shard. */
export type Transaction = (
  change: (rooms: Rooms, channels: ChatLine[][], guests?: Guest[]) => unknown,
  scope: { id?: string; session?: string }
) => Promise<unknown>;
/** Serves bounded MessagePack POSTs in both Vite and the serverless worker. */
// INV-NET-004
export const directoryRequest = async (
  request: Request,
  transaction: Transaction
) => {
  /** Encodes a directory result and prevents intermediary caching. */
  const reply = (value: unknown, status: number) =>
    new Response(encode(value), {
      headers: {
        'cache-control': 'no-store',
        'content-type': 'application/msgpack'
      },
      status
    });
  if (
    request.method !== 'POST' ||
    request.headers.get('content-type') !== 'application/msgpack'
  )
    return reply('MessagePack POST required', 415);
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin)
    return reply('Origin refused', 403);
  const reader = request.body?.getReader();
  if (!reader) return reply('Empty request', 400);
  const frame = new Uint8Array(4096);
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (chunk.value.length > frame.length - size) {
        await reader.cancel();
        return reply('Request too large', 413);
      }
      frame.set(chunk.value, size);
      size += chunk.value.length;
    }
    const data = decode(frame.subarray(0, size));
    if (data instanceof Error || !data.value || typeof data.value !== 'object')
      return reply('Invalid request', 400);
    const fields = data.value as Fields;
    if (typeof fields.op === 'string' && fields.op.startsWith('buddy'))
      fields.guest = await guestId(hex(fields.token, 64));
    const scope = {
      ...(typeof fields.id === 'string' && /^[0-9a-f]{32}$/u.test(fields.id)
        ? { id: fields.id }
        : {}),
      ...(typeof fields.session === 'string' &&
      /^[0-9a-f]{32,64}$/u.test(fields.session)
        ? { session: fields.session }
        : {})
    };
    const result = await transaction(
      (rooms, channels, guests = []) =>
        dispatch(rooms, fields, Date.now(), channels, guests),
      scope
    );
    return reply(result, 200);
  } catch (error) {
    return reply(
      error instanceof Error ? error.message : 'Directory unavailable',
      400
    );
  }
};
