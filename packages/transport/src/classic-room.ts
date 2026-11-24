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

/** Member-only directory reply. No member's bearer credential is exposed. */
export type DirectorySnapshot = {
  /** Explicit early round departures, indexed by the unchanged launch roster. */
  departures?: { sealed?: string; slot: number; tick: number }[];
  host: boolean;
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
    publicKey: string;
    ready: boolean;
  })[];
  /** Other seats are still finishing this round; waiting players cannot edit the next round yet. */
  roundActive?: true;
  settings: RoomSettings;
  /** Own index in the ordered roster; fixed for the duration of a round. */
  slot: number;
};

/** Maximum admitted humans per team and room. */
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
/** One player's confirmed team and ordered equipment, in the sim setup vocabulary. */
export type RoomProfile = {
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
    !('items' in raw)
  )
    return false;
  return (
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
