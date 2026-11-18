// The active-match record: the device's note that it is in a match, so a new tab or a reload opens the client that
// match requires (versions.md, "Carrying the versions", "Opening the game during a match"). It holds the room id and
// the match's versions, never the room secret, which travels only in the URL fragment (INV-NET-003). Its format is
// frozen and versioned, because every client version reads it. The storage is passed in (I/O stays at the edge).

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

/** Clears the record when the match ends or is left. */
// spec: docs/specs/release/versions.md#carrying-the-versions
export const clearActiveMatch = (storage: RecordStorage) => {
  storage.removeItem(ACTIVE_MATCH_KEY);
};
