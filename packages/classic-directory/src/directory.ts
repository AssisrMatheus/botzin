import { decode, encode } from '@botzin/codec/msgpack';
import {
  type Attributes,
  type ChatLine,
  copyAttributes,
  type CpuDifficulty,
  DEFAULT_ATTRIBUTES,
  type DirectorySnapshot,
  isAttributes,
  isCpuDifficulty,
  isRoomMode,
  isRoomProfile,
  ROOM_CAPACITY,
  ROOM_TEAM_CAPACITY,
  type RoomCpu,
  type RoomMode,
  roomModeOf,
  type RoomProfile,
  type RoomSettings,
  SEAT_ABSENT_AFTER_MS,
  toHex
} from '@botzin/transport/classic-room';

import { type Guest, guestRequest } from './contacts.ts';
import {
  claimFinish,
  counts,
  type FinishedMatch,
  finishReport,
  type FinishServices,
  settleFinish
} from './finish.ts';
import { guestId } from './guest-id.ts';
import { guestName } from './nickname.ts';
import {
  expireSeats,
  graceEndsAt,
  hostSlot,
  migrateHost,
  seatPresence,
  seatState,
  tracksPresence
} from './presence.ts';
import {
  epochKeys,
  type RankedPresence,
  registerBoundary,
  witnessAbsence,
  witnessHeartbeat,
  witnessSilence
} from './ranked-presence.ts';
import {
  roomAllowed,
  type SeatClaims,
  verifySeatTicket
} from './seat-ticket.ts';

/** Slots 0–3 retain original channel histories. Slot 4 holds global lobby chat. */
export type Channels = ChatLine[][];
/** One admission, with a private bearer token scoped to this directory room. */
export type Member = Omit<RoomProfile, 'attributes'> & {
  /** Account id from a verified seat ticket; absent for guests (ADR 0062, T-527). */
  account?: string;
  /** Absent in rooms stored before attributes existed; read through the default. */
  attributes?: Attributes;
  /** When the seat quit the launched round (`away`, ms); cleared when it reclaims. Its grace runs from here. */
  awayAt?: number;
  /** A departed seat remains in the active round roster until every remaining player returns. */
  departureSeal?: string;
  departureTick?: number;
  detached?: true;
  /** Its grace ended (or it was given up): the seat keeps its slot until the room reopens but never acts again. */
  expired?: true;
  keyEnvelope?: string;
  /** It left the room while away: its token no longer acts, but the seat stays `absent` until its grace ends. */
  left?: true;
  /** Committed level from the ticket, 1 to 3; absent means a guest, level 1. */
  level?: number;
  nickname: string;
  /** Patente badge from the ticket; absent for guests. */
  patent?: number;
  publicKey: string;
  /** Ranking position at admission; absent for guests and unranked accounts. */
  rank?: number;
  /** Directory-authenticated ranked heartbeat and absence history. */
  rankedPresence?: RankedPresence;
  /**
   * The per-match key, seed commitment and match id this seat registered for the launched round (`rankKey`, T-528);
   * absent until it registers. Final once set; cleared when the room reopens.
   */
  rankKey?: RankKey;
  ready: boolean;
  returned: boolean;
  seen: number;
  session?: string;
  token: string;
};
/** Stored on the directory shard. Match key material stays with the peers. */
export type Room = {
  /** CPU seats the host added, in the order added, while their team has a free slot; kept through rounds and host changes (ADR 0061). */
  cpus?: RoomCpu[];
  /**
   * Slot of the host while a launched round moved the role off slot 0 (an absent host); absent
   * means slot 0. The waiting room always has its host at slot 0.
   */
  host?: number;
  id: string;
  launch: null | string;
  /** A room-wide transport choice retained through rematches. */
  managedRelay?: true;
  messages: ChatLine[];
  /** Immutable play mode; omitted on older stored normal rooms. */
  mode?: RoomMode;
  /** New clients advertise support for the ten-seat roster. */
  multi?: true;
  name: string;
  nextLaunch?: string;
  players: Member[];
  /** Latest time a ranked report may wait for a recently disconnected seat's lease (ms). */
  reportDeadline?: number;
  /** Previously authenticated reporter, allowed to resubmit a deferred finish after exiting the room. */
  reportingSeat?: number;
  settings: RoomSettings;
  verifier: string;
  versions: string;
};
/** The bounded shard can be committed in one Durable Object transaction. */
export type Rooms = Room[];
/** A request after MessagePack decoding. */
type Fields = Record<string, unknown>;

/** A seat's registration of its per-match key for the launched round (lower-case hex), and when it arrived (ms). */
type RankKey = { at: number; commit: string; key: string; matchId: string };

/**
 * How long after the round's first registration the other seats may still register theirs (ms). Every seat derives its
 * key and the match id when the commit-reveal settles, at the same moment give or take a round trip, and registers then,
 * before tick 0; a seat that holds its registration back to decide once the match is going its way finds it closed.
 */
// spec: docs/specs/networking/classic-directory.md#ranked-key-registration
export const RANK_KEY_WINDOW_MS = 30_000;

/**
 * Whether a launched round holds its room and its departed members until every seat returns: a multi-seat round of
 * more than one player, or a round that counts (no CPU seat, more than one player: its report may award points, T-528). A seat that
 * returns or leaves mid-round then never reopens or deletes the room under the others, so the seat still playing reports
 * the round with the departed seat dropped; the room goes at that report, at the last return, or when every seat's grace
 * ended.
 */
// spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
const holdsRound = (room: Room) =>
  room.launch !== null &&
  ((room.multi === true && room.players.length > 1) || counts(room));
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
  !member.detached &&
  !member.left &&
  (member.token === candidate.token ||
    member.publicKey === candidate.publicKey ||
    (candidate.session !== undefined && member.session === candidate.session));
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
  if (
    rooms.some(
      (room) =>
        room.versions !== versions &&
        room.launch &&
        room.players.some(
          (member) => sameSeat(member, candidate) && !member.returned
        )
    )
  )
    throw new Error('Return from the current round first');
  for (let index = rooms.length - 1; index >= 0; index--) {
    const room = rooms[index];
    if (!room || room.versions === versions) continue;
    const at = room.players.findIndex((member) => sameSeat(member, candidate));
    if (at < 0) continue;
    if (holdsRound(room)) {
      const member = room.players[at];
      if (member?.returned) {
        member.detached = true;
        continue;
      }
    }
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
// spec: docs/specs/game/player-attributes.md#validation
const memberOf = (
  fields: Fields,
  now: number,
  team: number,
  settings: RoomSettings,
  identity: null | SeatClaims
): Member => {
  const session = sessionOf(fields.session);
  return {
    ...(identity
      ? {
          account: identity.account,
          level: identity.level,
          patent: identity.patent,
          ...(identity.rank === null ? {} : { rank: identity.rank })
        }
      : {}),
    ...(fields.profile === undefined
      ? {
          attributes: copyAttributes(DEFAULT_ATTRIBUTES),
          botDef: settings.channel === 888 ? 'BotG201Shape' : 'Bot01Shape',
          items: settings.channel === 888 ? ['AssaultPistol'] : ['SingleCannon']
        }
      : isRoomProfile(fields.profile)
        ? {
            attributes: copyAttributes(fields.profile.attributes),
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
/** Counts the seats of one team: its players and its CPU. */
const teamCount = (room: Pick<Room, 'cpus' | 'players'>, team: number) =>
  room.players.filter((member) => member.team === team).length +
  (room.cpus ?? []).filter((cpu) => cpu.team === team).length;
/** Counts every seat of a room, players and CPUs. */
const seatCount = (room: Pick<Room, 'cpus' | 'players'>) =>
  room.players.length + (room.cpus?.length ?? 0);

/** Balances new admissions, choosing randomly when both teams have the same population. */
const joinTeam = (room: Pick<Room, 'cpus' | 'players'>) => {
  const red = teamCount(room, 1);
  const white = teamCount(room, 2);
  return red === white
    ? 1 + ((crypto.getRandomValues(new Uint8Array(1))[0] ?? 0) % 2)
    : red < white
      ? 1
      : 2;
};

/** Issues one round challenge per waiting-room generation. */
const freshLaunch = () =>
  toHex(crypto.getRandomValues(new Uint8Array(16)).buffer);

/** Clears per-round state before reopening admissions. */
// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
const reopen = (room: Room) => {
  const host = room.players[hostSlot(room)];
  room.launch = null;
  delete room.host;
  delete room.reportDeadline;
  delete room.reportingSeat;
  if (room.multi) room.nextLaunch = freshLaunch();
  room.players = room.players.filter(
    (player) => !player.detached && !player.left
  );
  // A host the round moved keeps the role: the waiting room has its host at slot 0.
  const at = host ? room.players.indexOf(host) : -1;
  if (at > 0) room.players.unshift(...room.players.splice(at, 1));
  for (const player of room.players) {
    player.ready = false;
    player.returned = false;
    delete player.keyEnvelope;
    delete player.rankKey;
    delete player.rankedPresence;
    delete player.departureTick;
    delete player.departureSeal;
    delete player.awayAt;
  }
};

/** Give a caller one additional lease interval to deliver a deferred report after its retry deadline. */
const keepReportUntil = (room: Room) =>
  room.reportDeadline === undefined
    ? 0
    : room.reportDeadline + SEAT_ABSENT_AFTER_MS;

/**
 * Brings a launched multi-seat round up to `now` before a request reads it: expires the seats whose grace ended, then
 * reopens the room once every seat returned, left or expired, or reports it gone when none is left; otherwise moves the
 * host role off a seat that no longer holds it.
 * @returns `'gone'` when every seat expired or left and the room should be deleted
 */
// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
const settleRound = (room: Room, now: number) => {
  if (!tracksPresence(room)) return 'live';
  witnessSilence(room, now);
  expireSeats(room, now);
  if (now < keepReportUntil(room)) return 'live';
  if (room.players.every((player) => player.detached)) return 'gone';
  if (room.players.every((player) => player.returned || player.detached))
    reopen(room);
  else migrateHost(room, now);
  return 'live';
};

/** Reads a departure tick: a stamped sim tick, an unsigned 32-bit integer. */
const tickOf = (value: unknown) =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= 0xffff_ffff
    ? value
    : invalid();

/** Checks sealed per-peer key material against the admitted roster before launching. */
const launchRound = (room: Room, fields: Fields) => {
  // A new round starts with no registered keys (a key of an earlier round never ranks this one).
  for (const player of room.players) delete player.rankKey;
  if (
    !room.multi &&
    fields.launch === undefined &&
    fields.keyEnvelopes === undefined &&
    room.players.length === 2
  ) {
    room.launch = toHex(crypto.getRandomValues(new Uint8Array(16)).buffer);
    return;
  }
  const launch = hex(fields.launch, 32);
  if (room.multi && room.nextLaunch !== launch) return invalid();
  const envelopes = fields.keyEnvelopes;
  if (!Array.isArray(envelopes) || envelopes.length !== room.players.length)
    return invalid();
  const sealed = room.players.map((player) => {
    const entry: unknown = envelopes.find(
      (value: unknown) =>
        typeof value === 'object' &&
        value !== null &&
        'publicKey' in value &&
        value.publicKey === player.publicKey
    );
    if (
      typeof entry !== 'object' ||
      entry === null ||
      !('envelope' in entry) ||
      typeof entry.envelope !== 'string' ||
      entry.envelope.length !== 120 ||
      !/^[0-9a-f]+$/u.test(entry.envelope)
    )
      return invalid();
    return { envelope: entry.envelope, player };
  });
  for (const { envelope, player } of sealed) player.keyEnvelope = envelope;
  room.launch = launch;
  delete room.nextLaunch;
};

/** The member-only snapshot omits admission credentials. */
const snapshot = (
  room: Room,
  self: Member,
  now: number
): DirectorySnapshot => ({
  ...(tracksPresence(room) && self.awayAt !== undefined && !self.returned
    ? { away: true }
    : {}),
  cpus: (room.cpus ?? []).map(({ difficulty, team }) => ({
    difficulty,
    team
  })),
  ...(room.managedRelay ? { managedRelay: true } : {}),
  ...(room.multi && room.launch
    ? {
        departures: room.players.flatMap((player, slot) =>
          player.departureTick === undefined
            ? []
            : [
                {
                  ...(player.departureSeal && !self.returned
                    ? { sealed: player.departureSeal }
                    : {}),
                  slot,
                  tick: player.departureTick
                }
              ]
        )
      }
    : {}),
  ...(room.players[hostSlot(room)] === self && room.nextLaunch
    ? { nextLaunch: room.nextLaunch }
    : {}),
  host: room.players[hostSlot(room)] === self,
  hostSlot: hostSlot(room),
  id: room.id,
  ...(self.keyEnvelope && room.launch ? { keyEnvelope: self.keyEnvelope } : {}),
  launch: self.returned ? null : room.launch,
  ...(self.returned && room.launch ? { roundActive: true } : {}),
  ...(tracksPresence(room)
    ? { rankEpochs: epochKeys(room), seats: seatPresence(room, now) }
    : {}),
  messages: room.messages,
  mode: roomModeOf(room.mode),
  name: room.name,
  players: room.players.map(
    ({
      attributes,
      botDef,
      items,
      nickname,
      patent,
      publicKey,
      rank,
      ready,
      team
    }) => ({
      // Rooms stored before attributes existed carry none: fill the default.
      attributes: isAttributes(attributes)
        ? copyAttributes(attributes)
        : copyAttributes(DEFAULT_ATTRIBUTES),
      botDef,
      items,
      nickname,
      ...(patent === undefined ? {} : { patent }),
      publicKey,
      ...(rank === undefined ? {} : { rank }),
      ready,
      team
    })
  ),
  settings: room.settings,
  slot: room.players.indexOf(self)
});
/** Keeps the latest twenty lines of guest chat in each room or public channel. */
const appendLine = (lines: ChatLine[], nickname: string, text: unknown) => {
  lines.push({ id: crypto.randomUUID(), nickname, text: label(text, 240) });
  if (lines.length > 20) lines.shift();
};
const HARNESS_GUEST_RE = /^Guest-[0-9a-f]{6}$/;
const HARNESS_GLOBAL_CHAT_RE =
  /^(?:\*\*Global (?:Classic|Share|Solo) [0-9a-f]{8}\*\* \[Botzin\]\(https:\/\/server\.assisr\.com\/\)|Global (?:Classic|Share|Solo) [0-9a-f]{8})$/;

// spec: docs/specs/networking/classic-directory.md#global-lobby-chat
/** Drops retained global chat messages left by the browser e2e test harness in place. */
const purgeHarnessLines = (lines: ChatLine[]) => {
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index];
    if (
      line &&
      HARNESS_GUEST_RE.test(line.nickname) &&
      HARNESS_GLOBAL_CHAT_RE.test(line.text)
    ) {
      lines.splice(index, 1);
    }
  }
};
/** Time a seated player can be silent before its heartbeat expires. */
const HEARTBEAT_WINDOW_MS = 90_000;

/** The room expires when its last attached player's heartbeat expires. */
// spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
export const roomExpiresAt = (room: Room) =>
  room.players.reduce(
    (expiry, player) =>
      player.detached
        ? expiry
        : Math.max(
            expiry,
            // An in-round seat lives through its grace; a waiting or returned one through its heartbeat.
            tracksPresence(room) && !player.returned
              ? graceEndsAt(player)
              : player.seen + HEARTBEAT_WINDOW_MS
          ),
    keepReportUntil(room)
  );

/** The release versions of the rooms that exist at an instant, for the site's retention (ADR 0032). */
export type LiveReleases = {
  /** The distinct client versions, sorted. */
  clients: string[];
  /** The distinct `{assets, client, sim}` triples, sorted by client, then assets, then sim. */
  releases: { assets: string; client: string; sim: string }[];
};

/**
 * Lists the release versions of every room that exists at `now`, lobby or playing: a room whose last attached player's
 * heartbeat has expired is gone and does not count. Rooms are stored with `versions` as the JSON of
 * `[client, assets, sim]`; a malformed entry is skipped.
 */
// spec: docs/specs/networking/classic-directory.md#live-releases
export const liveReleases = (rooms: Rooms, now: number): LiveReleases => {
  const seen = new Map<
    string,
    { assets: string; client: string; sim: string }
  >();
  for (const room of rooms) {
    if (roomExpiresAt(room) <= now) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(room.versions);
    } catch {
      continue;
    }
    if (
      !Array.isArray(parsed) ||
      parsed.length !== 3 ||
      !parsed.every((entry) => typeof entry === 'string')
    )
      continue;
    const [client, assets, sim] = parsed as [string, string, string];
    seen.set(room.versions, { assets, client, sim });
  }
  const releases = [...seen.values()].toSorted(
    (a, b) =>
      a.client.localeCompare(b.client) ||
      a.assets.localeCompare(b.assets) ||
      a.sim.localeCompare(b.sim)
  );
  return {
    clients: [...new Set(releases.map((release) => release.client))],
    releases
  };
};

/** Error of a create or join the account's level does not allow (ADR 0062); the client shows its level notice. */
export const LEVEL_RESTRICTED = 'level_restricted';

/**
 * Whether every seated member's verified level (a guest's is 1) may play in `channel` (ADR 0062: `room >= level`).
 * @param room the room
 * @param channel the channel to check
 * @returns whether the gate admits them all
 */
const everyMemberAllowed = (room: Room, channel: number) =>
  room.players.every((member) => roomAllowed(channel, member.level ?? 1));

/**
 * Registers the seat's per-match public key, seed commitment and match id for the launched round (`rankKey`, T-528;
 * INV-NET-007, INV-NET-009). Only a seat of a launched round that counts and that has not returned; the round must be
 * the room's current launch. A registration is final: the same values again are accepted, others refused. The other
 * seats may register within `RANK_KEY_WINDOW_MS` of the first. Answers whether the registration is held; a round that
 * does not count holds none.
 */
// spec: docs/specs/networking/classic-directory.md#ranked-key-registration
const registerRankKey = (
  room: Room,
  self: Member,
  fields: Fields,
  now: number
) => {
  if (room.launch === null || fields.launch !== room.launch || self.returned)
    return invalid();
  const entry = {
    commit: hex(fields.commit, 64),
    key: hex(fields.key, 64),
    matchId: hex(fields.matchId, 64)
  };
  if (!counts(room)) return { registered: false };
  const known = self.rankKey;
  if (known) {
    if (
      known.commit !== entry.commit ||
      known.key !== entry.key ||
      known.matchId !== entry.matchId
    )
      throw new Error('Ranked key already registered');
    return { registered: true };
  }
  const opened = room.players.reduce(
    (first, member) => Math.min(first, member.rankKey?.at ?? Infinity),
    Infinity
  );
  if (now > opened + RANK_KEY_WINDOW_MS)
    throw new Error('Ranked registration closed');
  self.rankKey = { at: now, ...entry };
  if (tracksPresence(room) && room.players.length === 2)
    self.rankedPresence = {
      epochs: [],
      frontier: { at: now, tick: 0 },
      spans: []
    };
  return { registered: true };
};

/** Runs one directory operation atomically against a bounded shard. */
const dispatch = (
  rooms: Rooms,
  fields: Fields,
  now: number,
  channels: ChatLine[][],
  guests: Guest[],
  identity: null | SeatClaims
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
    if (roomExpiresAt(room) <= now || settleRound(room, now) === 'gone')
      rooms.splice(index, 1);
    else if (!room.launch)
      room.players = room.players.filter(
        (member, slot) =>
          slot === 0 ||
          member.session !== undefined ||
          member.seen + HEARTBEAT_WINDOW_MS > now
      );
  }
  const global = fields.op === 'globalMessages' || fields.op === 'globalSay';
  if (global || fields.op === 'channelMessages' || fields.op === 'channelSay') {
    const index = global ? 4 : [1, 2, 3, 888].indexOf(Number(fields.channel));
    if (index < 0) return invalid();
    const lines = (channels[index] ??= []);
    if (global) purgeHarnessLines(lines);
    if (fields.op === 'channelSay' || fields.op === 'globalSay')
      appendLine(lines, guestName(fields.nickname) ?? invalid(), fields.text);
    return lines;
  }
  if (fields.op === 'list')
    return rooms
      .filter(
        (room) =>
          room.versions === versions &&
          room.settings.channel === fields.channel &&
          !room.launch
      )
      .map((room) => ({
        ...(room.multi ? { capacity: ROOM_CAPACITY } : {}),
        channel: room.settings.channel,
        count: seatCount(room),
        id: room.id,
        locked: room.verifier !== '',
        mode: roomModeOf(room.mode),
        name: room.name,
        settings: room.settings
      }));
  const id = hex(fields.id, 32);
  if (fields.op === 'create') {
    if (rooms.length >= 48 || rooms.some((room) => room.id === id))
      throw new Error('Room unavailable');
    const name = label(fields.name, 64);
    if (name.length < 2) return invalid();
    const mode = modeOf(fields.mode);
    const settings = settingsOf(fields.settings);
    // spec: docs/specs/networking/classic-directory.md#account-identity-and-the-level-gate
    if (!roomAllowed(settings.channel, identity?.level ?? 1))
      throw new Error(LEVEL_RESTRICTED);
    const self = memberOf(
      fields,
      now,
      fields.multi === true ? joinTeam({ players: [] }) : 1,
      settings,
      identity
    );
    releaseOtherReleaseSeats(rooms, self, versions);
    if (hasActiveSeat(rooms, self)) throw new Error('Leave current room first');
    const room: Room = {
      ...(fields.managedRelay === true ? { managedRelay: true } : {}),
      id,
      launch: null,
      messages: [],
      mode,
      ...(fields.multi === true
        ? { multi: true, nextLaunch: freshLaunch() }
        : {}),
      name,
      players: [self],
      settings,
      verifier: fields.verifier === '' ? '' : hex(fields.verifier, 64),
      versions
    };
    rooms.push(room);
    return snapshot(room, self, now);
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
      (room.multi && fields.multi !== true) ||
      seatCount(room) >= (room.multi ? ROOM_CAPACITY : 2) ||
      fields.verifier !== room.verifier
    )
      throw new Error('Admission refused');
    // spec: docs/specs/networking/classic-directory.md#account-identity-and-the-level-gate
    if (!roomAllowed(room.settings.channel, identity?.level ?? 1))
      throw new Error(LEVEL_RESTRICTED);
    const self = memberOf(fields, now, joinTeam(room), room.settings, identity);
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
    return snapshot(room, self, now);
  }
  const self = room.players.find(
    (member) =>
      !member.detached && !member.left && member.token === fields.token
  );
  if (!self) throw new Error('Membership expired');
  // Any request is a heartbeat: a seat silent past `SEAT_ABSENT_AFTER_MS` but within its grace is present again.
  const seen = self.seen;
  self.seen = now;
  if (fields.op !== 'poll' && fields.op !== 'away' && fields.op !== 'reclaim')
    witnessHeartbeat(self, now, undefined, false);
  const host = self === room.players[hostSlot(room)];
  switch (fields.op) {
    // spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
    case 'away':
      if (
        !tracksPresence(room) ||
        fields.launch !== room.launch ||
        self.returned
      )
        return invalid();
      if (self.awayAt === undefined) {
        if (now - seen < SEAT_ABSENT_AFTER_MS)
          witnessHeartbeat(self, now, fields.frontier, false);
        witnessAbsence(self, now);
        self.awayAt = now;
      }
      break;
    // spec: docs/specs/game/cpu-players.md#rooms
    case 'cpu': {
      // Add: `team` and `difficulty`. Change: `index` and `difficulty`. Remove: `index` and a null `difficulty`.
      const { difficulty, index, team } = fields;
      const adding = index === undefined || index === null;
      if (
        !room.multi ||
        room.launch ||
        (adding
          ? (team !== 1 && team !== 2) || !isCpuDifficulty(difficulty)
          : !Number.isSafeInteger(index) ||
            (difficulty !== null && !isCpuDifficulty(difficulty)))
      )
        return invalid();
      if (!host) throw new Error('Only the room host can change the CPUs');
      const cpus = room.cpus ?? [];
      if (adding) {
        if (teamCount(room, team as number) >= ROOM_TEAM_CAPACITY)
          throw new Error('Team is full');
        cpus.push({
          difficulty: difficulty as CpuDifficulty,
          team: team as 1 | 2
        });
      } else {
        const current = cpus[index as number];
        if (!current) throw new Error('No such CPU');
        if (difficulty === null) cpus.splice(index as number, 1);
        else current.difficulty = difficulty as CpuDifficulty;
      }
      if (cpus.length === 0) delete room.cpus;
      else room.cpus = cpus;
      self.ready = false;
      break;
    }
    // spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
    case 'drop': {
      if (!tracksPresence(room) || fields.launch !== room.launch)
        return invalid();
      const slot = fields.slot;
      const tick = tickOf(fields.tick);
      if (typeof slot !== 'number' || !Number.isSafeInteger(slot))
        return invalid();
      const target = room.players[slot];
      if (!target) return invalid();
      if (!host) throw new Error('Only the match host can drop a seat');
      if (seatState(target, now) !== 'expired')
        throw new Error('Seat still in grace');
      // The agreed tick is final: a retry or a later host can repeat it, never move it.
      if (target.departureTick !== undefined && target.departureTick !== tick)
        throw new Error('Seat already dropped');
      target.departureTick = tick;
      break;
    }
    case 'kick': {
      const slot = fields.slot ?? (room.players.length === 2 ? 1 : undefined);
      if (
        !host ||
        room.launch ||
        typeof slot !== 'number' ||
        !Number.isInteger(slot) ||
        slot < 1 ||
        slot >= room.players.length
      )
        throw new Error(
          'Only the room host can remove the other waiting player'
        );
      if (room.multi && fields.publicKey !== room.players[slot]?.publicKey)
        throw new Error('Selected player changed');
      room.players.splice(slot, 1);
      self.ready = false;
      break;
    }
    case 'leave':
      if (holdsRound(room)) {
        // spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
        // A seat that quit may leave: its token stops acting, its seat stays absent until its grace ends.
        if (!self.returned && self.awayAt !== undefined) {
          self.left = true;
          self.ready = false;
          migrateHost(room, now);
          return null;
        }
        if (!self.returned)
          throw new Error('Return from the current round first');
        self.detached = true;
        return null;
      }
      if (host) rooms.splice(rooms.indexOf(room), 1);
      else {
        room.players.splice(room.players.indexOf(self), 1);
        reopen(room);
      }
      return null;
    case 'poll':
      witnessHeartbeat(
        self,
        now,
        fields.launch === room.launch ? fields.frontier : undefined,
        fields.launch === room.launch && fields.recovering === true
      );
      break;
    case 'profile':
      if (room.launch || self.ready || !isRoomProfile(fields.profile))
        return invalid();
      if (
        self.team !== fields.profile.team &&
        teamCount(room, fields.profile.team) >= ROOM_TEAM_CAPACITY
      )
        throw new Error('Team is full');
      self.team = fields.profile.team;
      self.attributes = copyAttributes(fields.profile.attributes);
      self.botDef = fields.profile.botDef;
      self.items = fields.profile.items;
      break;
    case 'rankKey':
      return registerRankKey(room, self, fields, now);
    // spec: docs/specs/networking/classic-directory.md#ranked-key-registration
    case 'rankLoss':
    case 'rankResume':
      registerBoundary(room, self, fields, now);
      return { registered: true };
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
    // spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
    case 'reclaim':
      if (!tracksPresence(room) || fields.launch !== room.launch)
        return invalid();
      if (self.returned) throw new Error('Seat not reclaimable');
      delete self.awayAt;
      witnessHeartbeat(self, now, fields.frontier, false);
      break;
    case 'rematch':
      if (room.launch && fields.launch === room.launch) {
        if (!holdsRound(room)) reopen(room);
        else if (!self.returned) {
          if (fields.tick === undefined && fields.sealed !== undefined)
            return invalid();
          if (fields.tick !== undefined) {
            const tick = tickOf(fields.tick);
            if (fields.sealed !== undefined) {
              if (
                typeof fields.sealed !== 'string' ||
                fields.sealed.length === 0 ||
                fields.sealed.length > 32 * 1024 ||
                fields.sealed.length % 4 !== 0 ||
                !/^[A-Za-z0-9+/]+={0,2}$/u.test(fields.sealed)
              )
                return invalid();
              self.departureSeal = fields.sealed;
            }
            self.departureTick = tick;
          }
          self.returned = true;
          self.ready = false;
          delete self.awayAt;
          // spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
          if (
            now >= keepReportUntil(room) &&
            room.players.every((player) => player.returned || player.detached)
          )
            reopen(room);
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
    case 'settings': {
      if (!host || room.launch || fields.mode !== undefined) return invalid();
      const next = settingsOf(fields.settings);
      // spec: docs/specs/networking/classic-directory.md#account-identity-and-the-level-gate
      // A channel change re-checks every seated member, so a host cannot move a room below a member's level.
      if (!everyMemberAllowed(room, next.channel))
        throw new Error(LEVEL_RESTRICTED);
      room.settings = next;
      for (const member of room.players) member.ready = false;
      break;
    }
    // spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
    case 'start':
      if (
        !host ||
        room.launch ||
        room.players.length < (room.multi ? 1 : 2) ||
        room.players.some((member) => !member.ready)
      )
        throw new Error('All players must be ready');
      if (seatCount(room) > 1 && teamCount(room, 1) !== teamCount(room, 2))
        throw new Error('Choose opposing teams');
      // Defence in depth: no round launches with a member whose level the room's channel refuses.
      if (!everyMemberAllowed(room, room.settings.channel))
        throw new Error(LEVEL_RESTRICTED);
      launchRound(room, fields);
      break;
    default:
      return invalid();
  }
  // spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
  if (tracksPresence(room)) migrateHost(room, now);
  return snapshot(room, self, now);
};
/** A transactional persistence adapter, or the in-memory development shard. */
export type Transaction = (
  change: (
    rooms: Rooms,
    channels: ChatLine[][],
    guests?: Guest[],
    /** Matches whose rooms a report deleted, kept for the other seats' reports (T-528). */
    finished?: FinishedMatch[]
  ) => unknown,
  scope: {
    channel?: number;
    id?: string;
    op?: string;
    roundKey?: string;
    session?: string;
  }
) => Promise<unknown>;
/** Largest frame of any operation but `finish`. */
const FRAME_BYTES = 48 * 1024;
/** Largest `finish` frame: it carries the match replay (T-528), within the codec's 1 MiB frame. */
const FINISH_FRAME_BYTES = 1024 * 1024;
/** Serves bounded MessagePack POSTs in both Vite and the serverless worker. */
// INV-NET-004
export const directoryRequest = async (
  request: Request,
  transaction: Transaction,
  /** Seat-ticket secret (`ACCOUNTS_SERVICE_SECRET`); without it every client is a guest. */
  ticketSecret?: string,
  /** The accounts worker, the validator and the award table for `finish` (T-528); without them a report awards nothing. */
  services?: FinishServices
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
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (chunk.value.length > FINISH_FRAME_BYTES - size) {
        await reader.cancel();
        return reply('Request too large', 413);
      }
      chunks.push(chunk.value);
      size += chunk.value.length;
    }
    const frame = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      frame.set(chunk, at);
      at += chunk.length;
    }
    const data = decode(frame);
    if (data instanceof Error || !data.value || typeof data.value !== 'object')
      return reply('Invalid request', 400);
    const fields = data.value as Fields;
    // Only a match report carries a replay; every other operation keeps the small frame.
    if (fields.op !== 'finish' && size > FRAME_BYTES)
      return reply('Request too large', 413);
    // spec: docs/specs/networking/classic-directory.md#match-report-and-awards
    if (fields.op === 'finish') {
      const report = finishReport(fields);
      const plan = (await transaction(
        (rooms, _channels, _guests, finished = []) =>
          claimFinish(rooms, finished, report, Date.now()),
        { id: report.room, op: 'finish' }
      )) as Parameters<typeof settleFinish>[0];
      if (plan.kind === 'retry')
        return reply({ retryAfterMs: plan.retryAfterMs }, 425);
      const pending = await settleFinish(plan, services);
      if (plan.kind === 'first' && pending.length > 0)
        await transaction(
          (_rooms, _channels, _guests, finished = []) => {
            const match = finished.find(
              (entry) => entry.matchId === plan.matchId
            );
            if (match) match.pending = pending;
            return null;
          },
          { roundKey: plan.roundKey }
        );
      return reply({ ok: true, pending }, 200);
    }
    if (typeof fields.op === 'string' && fields.op.startsWith('buddy'))
      fields.guest = await guestId(hex(fields.token, 64));
    const scope = {
      channel: Number(fields.channel),
      op: typeof fields.op === 'string' ? fields.op : '',
      ...(typeof fields.id === 'string' && /^[0-9a-f]{32}$/u.test(fields.id)
        ? { id: fields.id }
        : {}),
      ...(typeof fields.session === 'string' &&
      /^[0-9a-f]{32,64}$/u.test(fields.session)
        ? { session: fields.session }
        : {})
    };
    // Only a ticket the accounts worker signed gives an identity; any other claim in the payload is ignored, and an
    // unverifiable ticket makes the player a guest (never blocks play, ADR 0062 "Offline").
    const identity =
      fields.op === 'create' || fields.op === 'join'
        ? await verifySeatTicket(
            ticketSecret,
            fields.ticket,
            Math.floor(Date.now() / 1000)
          )
        : null;
    const result = await transaction(
      (rooms, channels, guests = []) =>
        dispatch(rooms, fields, Date.now(), channels, guests, identity),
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
