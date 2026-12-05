// The active-match record: the device's note that it is in a match, so a new tab or a reload opens the client that
// match requires (versions.md, "Carrying the versions", "Opening the game during a match"). It holds the room id and
// the match's versions, never the room secret, which travels only in the URL fragment (INV-NET-003). Its format is
// frozen and versioned, because every client version reads it. Beside it, under its own key, the rejoin entry keeps
// the match page's own link (secret included, the INV-NET-003 device-local exception) and the last time the match
// page ran, so the page can offer the link while the seat can still be reclaimed. The storage is passed in (I/O stays
// at the edge).

import { SEAT_GRACE_MS } from '@botzin/transport/classic-room';

import type { Versions } from './versions.ts';

/** The record as stored: `{ "format": 1, "room": "…", "versions": { … } }`. */
// spec: docs/specs/release/versions.md#carrying-the-versions
export type ActiveMatchRecord = {
  readonly format: 1;
  readonly room: string;
  readonly versions: Versions;
};

/** The part of `Storage` the record uses (`localStorage` in the page; a map in tests). */
export type RecordStorage = Pick<Storage, 'getItem' | 'removeItem' | 'setItem'>;

/** The storage key, shared by every client version: it never changes. */
export const ACTIVE_MATCH_KEY = 'botzin.activeMatch';

/** Narrows to a plain object. */
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether `value` has exactly these keys. */
const exactly = (
  value: Readonly<Record<string, unknown>>,
  keys: readonly string[]
) =>
  Object.keys(value).length === keys.length &&
  keys.every((key) => key in value);

/** Validates a stored record: format 1, a room id, the three versions; any other shape (a secret included) is refused. */
// spec: docs/specs/release/versions.md#carrying-the-versions
export const parseActiveMatch = (
  value: unknown
): ActiveMatchRecord | undefined => {
  if (!isRecord(value) || !exactly(value, ['format', 'room', 'versions'])) {
    return undefined;
  }

  const { format, room, versions } = value;

  if (
    format !== 1 ||
    typeof room !== 'string' ||
    room.length === 0 ||
    !isRecord(versions) ||
    !exactly(versions, ['assets', 'client', 'sim']) ||
    typeof versions.assets !== 'string' ||
    typeof versions.client !== 'string' ||
    (versions.sim !== null && typeof versions.sim !== 'string')
  ) {
    return undefined;
  }

  return value as ActiveMatchRecord;
};

/** Reads the record; a missing or unreadable one is undefined (an unreadable one is also removed). */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const readActiveMatch = (
  storage: RecordStorage
): ActiveMatchRecord | undefined => {
  const text = storage.getItem(ACTIVE_MATCH_KEY);

  if (text === null) {
    return undefined;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }

  const record = parseActiveMatch(parsed);

  if (record === undefined) {
    storage.removeItem(ACTIVE_MATCH_KEY);
  }

  return record;
};

/** Writes the record at match start. Only the room id and the versions are stored: the secret has no field to go in. */
// spec: docs/specs/release/versions.md#carrying-the-versions
export const writeActiveMatch = (
  storage: RecordStorage,
  room: string,
  versions: Versions
) => {
  const record: ActiveMatchRecord = {
    format: 1,
    room,
    versions: {
      assets: versions.assets,
      client: versions.client,
      sim: versions.sim
    }
  };

  storage.setItem(ACTIVE_MATCH_KEY, JSON.stringify(record));
};

/** The rejoin entry's storage key, read only by clients that know it; older clients ignore it. */
export const REJOIN_KEY = 'botzin.activeMatch.rejoin';

/**
 * How long after the match page last ran its seat may still be reclaimed: the seat grace every peer keeps for a lost
 * seat. After it the peers have removed the seat, so the room no longer exists for this device.
 */
// spec: docs/specs/release/versions.md#carrying-the-versions
export const REJOIN_WINDOW_MS = SEAT_GRACE_MS;

/** How often a running match page refreshes the entry's `seen` time. */
export const REJOIN_HEARTBEAT_MS = 10_000;

/**
 * The rejoin entry as stored: `{ "format": 1, "link": "https://…#r=…&s=…", "room": "…", "seen": <epoch ms> }`. It
 * never leaves the device.
 */
// spec: docs/specs/release/versions.md#carrying-the-versions
export type RejoinEntry = {
  readonly format: 1;
  readonly link: string;
  readonly room: string;
  readonly seen: number;
};

/** Whether `link` is an http(s) URL that carries a fragment: anything else is never offered as a link. */
const isMatchLink = (link: string) => {
  try {
    const url = new URL(link);

    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.hash.length > 1
    );
  } catch {
    return false;
  }
};

/** Validates a stored rejoin entry; any other shape is refused. */
// spec: docs/specs/release/versions.md#carrying-the-versions
export const parseRejoin = (value: unknown): RejoinEntry | undefined => {
  if (!isRecord(value) || !exactly(value, ['format', 'link', 'room', 'seen'])) {
    return undefined;
  }

  const { format, link, room, seen } = value;

  return format === 1 &&
    typeof room === 'string' &&
    room.length > 0 &&
    typeof link === 'string' &&
    isMatchLink(link) &&
    typeof seen === 'number' &&
    Number.isFinite(seen)
    ? (value as RejoinEntry)
    : undefined;
};

/** Reads the rejoin entry; a missing or unreadable one is undefined (an unreadable one is also removed). */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const readRejoin = (storage: RecordStorage): RejoinEntry | undefined => {
  const text = storage.getItem(REJOIN_KEY);

  if (text === null) {
    return undefined;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }

  const entry = parseRejoin(parsed);

  if (entry === undefined) {
    storage.removeItem(REJOIN_KEY);
  }

  return entry;
};

/** Writes the rejoin entry: the match page's link and the time it last ran (`seen`, epoch ms). */
// spec: docs/specs/release/versions.md#carrying-the-versions
export const writeRejoin = (
  storage: RecordStorage,
  room: string,
  link: string,
  seen: number
) => {
  const entry: RejoinEntry = { format: 1, link, room, seen };

  storage.setItem(REJOIN_KEY, JSON.stringify(entry));
};

/**
 * The entry's link and the time its seat grace ends (epoch ms) when it names `room` and the seat can still be
 * reclaimed at `now`, else undefined.
 */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const rejoinLink = (
  entry: RejoinEntry | undefined,
  room: string,
  now: number
): undefined | { readonly link: string; readonly until: number } =>
  entry?.room === room && now - entry.seen < REJOIN_WINDOW_MS
    ? { link: entry.link, until: entry.seen + REJOIN_WINDOW_MS }
    : undefined;

/** Clears the record and the rejoin entry when the match ends or is left. */
// spec: docs/specs/release/versions.md#carrying-the-versions
export const clearActiveMatch = (storage: RecordStorage) => {
  storage.removeItem(ACTIVE_MATCH_KEY);
  if (storage.getItem(REJOIN_KEY) !== null) storage.removeItem(REJOIN_KEY);
};
