import type { PeerVersions } from './transport.ts';

/** The release tuple scopes room listings and admission. */
export type ClassicVersions = PeerVersions & { sim: string };

/** Play modes supported for classic directory rooms, chosen at creation. */
export const ROOM_MODES = ['normal', 'sandbox'] as const;

/** Play mode of a classic directory room, immutable for the room's lifetime. */
export type RoomMode = (typeof ROOM_MODES)[number];

/** Checks whether a wire value is a valid classic room play mode. */
export const isRoomMode = (raw: unknown): raw is RoomMode =>
  raw === 'normal' || raw === 'sandbox';

/** Normalizes a room mode from wire or persisted storage, defaulting older normal rooms. */
export const roomModeOf = (raw: unknown): RoomMode =>
  raw === 'sandbox' ? 'sandbox' : 'normal';

/** CPU difficulties a host can seat, in menu order (ADR 0061, `docs/specs/game/cpu-players.md`). */
export const CPU_DIFFICULTIES = ['novice', 'advanced', 'pro'] as const;

/** Difficulty of a CPU seat; the simulation's `CpuDifficulty`. */
export type CpuDifficulty = (typeof CPU_DIFFICULTIES)[number];

/** Checks a wire value is a CPU difficulty. */
export const isCpuDifficulty = (raw: unknown): raw is CpuDifficulty =>
  raw === 'novice' || raw === 'advanced' || raw === 'pro';

/** A CPU seat of a room: always ready, with no key; a team holds as many as it has free slots. */
export type RoomCpu = { difficulty: CpuDifficulty; team: 1 | 2 };

/**
 * Orders a room's CPU seats as the launch roster lists them, after the players: team 1, then team 2, each in list order.
 * @param cpus the room's CPU seats, in the order the host added them
 * @returns the seats with their list index, sorted
 */
// spec: docs/specs/game/cpu-players.md#rooms
export const cpuSeatOrder = (
  cpus: readonly RoomCpu[]
): (RoomCpu & { index: number })[] =>
  cpus
    .map((cpu, index) => ({ ...cpu, index }))
    .toSorted((a, b) => a.team - b.team || a.index - b.index);

/**
 * The name a CPU seat plays under, numbered per room in list order so no two share one (`CPU 2 (Pro)`).
 * @param index the CPU's position in the room's list
 * @param difficulty its difficulty
 * @returns the display name
 */
// spec: docs/specs/game/cpu-players.md#rooms
export const cpuSeatName = (index: number, difficulty: CpuDifficulty) =>
  `CPU ${String(index + 1)} (${difficulty.charAt(0).toUpperCase()}${difficulty.slice(1)})`;

/**
 * How long a seat of a launched round may be silent before the directory shows it `absent` and moves the host role
 * off it (ms). Seats poll every 1.5 s, so this is four missed polls.
 */
// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
export const SEAT_ABSENT_AFTER_MS = 6_000;

/**
 * How long an absent seat of a launched round keeps its slot and may reclaim it (ms), counted from its last request
 * on a heartbeat loss and from the quit on an explicit `away`. After it the seat is `expired`.
 */
// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
export const SEAT_GRACE_MS = 150_000;

/** Member-only directory reply. No member's bearer credential is exposed. */
export type DirectorySnapshot = {
  /** Own seat quit the launched round (`away`) and has not reclaimed it. */
  away?: true;
  /** CPU seats added by the host, at most one per team; absent from older directories. */
  cpus?: RoomCpu[];
  /** Explicit early round departures, indexed by the unchanged launch roster. */
  departures?: { sealed?: string; slot: number; tick: number }[];
  /** Own seat holds the host role (`slot === hostSlot`). */
  host: boolean;
  /** Slot of the room's host; absent from older directories, where it is 0. Moves off an absent seat mid-round. */
  hostSlot?: number;
  id: string;
  /** Sealed group key for this recipient only. */
  keyEnvelope?: string;
  launch: null | string;
  /** The host requested the same-origin encrypted relay for every seat. */
  managedRelay?: true;
  messages: ChatLine[];
  mode: RoomMode;
  name: string;
  /** Fresh waiting-room challenge for the host preparing its key envelopes. */
  nextLaunch?: string;
  players: (RoomProfile & {
    nickname: string;
    /** Patente badge of a signed-in seat (1 to 9); absent for guests (ADR 0062). */
    patent?: number;
    publicKey: string;
    /** Ranking position when the account was seated; absent for guests and unranked accounts. */
    rank?: number;
    ready: boolean;
  })[];
  /** Public keys that a returning seat registered for its subsequent ranked input epochs. */
  rankEpochs?: { epoch: number; key: string; slot: number }[];
  /** Other seats are still finishing this round; waiting players cannot edit the next round yet. */
  roundActive?: true;
  /** Presence of every roster slot while a multi-seat round is launched, in slot order. */
  seats?: SeatPresence[];
  settings: RoomSettings;
  /** Own index in the ordered roster; fixed for the duration of a round. */
  slot: number;
};

/** One roster slot's presence in a launched round; `graceMs` is the time left of an `absent` seat's grace. */
export type SeatPresence = { graceMs?: number; slot: number; state: SeatState };

/** Presence of one roster slot of a launched round, as the directory sees it. */
export type SeatState = 'absent' | 'expired' | 'present' | 'returned';

/** Maximum seats per team and room, players and CPUs together. */
export const ROOM_TEAM_CAPACITY = 5;
export const ROOM_CAPACITY = ROOM_TEAM_CAPACITY * 2;

/** Fields visible to channel visitors. */
export type RoomListing = {
  capacity?: number;
  channel: number;
  count: number;
  id: string;
  locked: boolean;
  mode: RoomMode;
  name: string;
  settings: RoomSettings;
};

/** Settings selected in GameLobbyGui (base/server/gamelobby.cs:143-183). */
export type RoomSettings = {
  bots: number;
  channel: number;
  map: string;
  turnSeconds: number;
  wind: boolean;
};

/** Encodes WebCrypto outputs as a fragment-safe string. */
export const toHex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (value) =>
    value.toString(16).padStart(2, '0')
  ).join('');

/** A guest chat line. Its sender is supplied by membership for room chat. */
export type ChatLine = { id: string; nickname: string; text: string };
/**
 * Total attribute points every allocation adds up to.
 *
 * The Rust constants in `packages/game-schema/src/common.rs` are the source.
 */
// spec: docs/specs/game/player-attributes.md#validation
export const ATTRIBUTE_BUDGET = 400;
/** Lowest value of one attribute; the Rust constant in `common.rs` is the source. */
// spec: docs/specs/game/player-attributes.md#validation
export const ATTRIBUTE_MIN = 50;
/** Highest value of one attribute; the Rust constant in `common.rs` is the source. */
// spec: docs/specs/game/player-attributes.md#validation
export const ATTRIBUTE_MAX = 200;

/** A player's four attributes (ST, DX, IQ, HT), owned by the player and independent of the bot. */
export type Attributes = { dx: number; ht: number; iq: number; st: number };

/** The allocation of a new player and of every AI bot: 100 in each attribute. */
// spec: docs/specs/game/player-attributes.md#budget
export const DEFAULT_ATTRIBUTES: Readonly<Attributes> = Object.freeze({
  dx: 100,
  ht: 100,
  iq: 100,
  st: 100
});

/** Keys of an allocation, the only ones the wire accepts. */
const ATTRIBUTE_KEYS = ['dx', 'ht', 'iq', 'st'] as const;

/**
 * Accepts only a plain object with exactly the four keys, each a safe integer within
 * `ATTRIBUTE_MIN..=ATTRIBUTE_MAX`, adding up to exactly `ATTRIBUTE_BUDGET`. Nothing is clamped.
 */
// spec: docs/specs/game/player-attributes.md#validation
export const isAttributes = (raw: unknown): raw is Attributes => {
  if (
    typeof raw !== 'object' ||
    raw === null ||
    Array.isArray(raw) ||
    (Object.getPrototypeOf(raw) !== Object.prototype &&
      Object.getPrototypeOf(raw) !== null)
  )
    return false;
  const keys = Object.keys(raw).sort();
  if (keys.length !== ATTRIBUTE_KEYS.length) return false;
  if (!ATTRIBUTE_KEYS.every((key, at) => keys[at] === key)) return false;
  let sum = 0;
  for (const key of ATTRIBUTE_KEYS) {
    const value: unknown = (raw as Record<string, unknown>)[key];
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < ATTRIBUTE_MIN ||
      value > ATTRIBUTE_MAX
    )
      return false;
    sum += value;
  }
  return sum === ATTRIBUTE_BUDGET;
};

/** Copies a validated allocation to a fresh object holding only the four keys. */
export const copyAttributes = (value: Attributes): Attributes => ({
  dx: value.dx,
  ht: value.ht,
  iq: value.iq,
  st: value.st
});

/** One player's confirmed team and ordered equipment, in the sim setup vocabulary. */
export type RoomProfile = {
  attributes: Attributes;
  botDef: string;
  items: readonly string[];
  team: number;
};
/** Checks the bounded wire form; the simulation validates catalog membership against its versioned content. */
export const isRoomProfile = (raw: unknown): raw is RoomProfile => {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('team' in raw) ||
    !('botDef' in raw) ||
    !('items' in raw) ||
    !('attributes' in raw)
  )
    return false;
  return (
    isAttributes(raw.attributes) &&
    (raw.team === 1 || raw.team === 2) &&
    typeof raw.botDef === 'string' &&
    /^[A-Za-z0-9]{1,64}$/u.test(raw.botDef) &&
    Array.isArray(raw.items) &&
    raw.items.length <= 10 &&
    raw.items.every(
      (item: unknown) =>
        typeof item === 'string' && /^[A-Za-z0-9]{1,64}$/u.test(item)
    )
  );
};
