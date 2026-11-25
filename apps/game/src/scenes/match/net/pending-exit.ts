// A seat's explicit exit that the directory has not acknowledged yet (spec: match.md, "Reconnecting"): the intent while
// the page catches up with its peers, then the departure it offered. Kept in the page's storage under the room, so a
// refresh or a lost network does not forget it; only the shell, on the server's acknowledgement, clears it.
import type { RecordStorage } from '../../../engine/versions/active-match.ts';

/** The storage key prefix; the room id follows. */
export const PENDING_EXIT_KEY = 'botzin.pendingExit:';

/** A stored exit: without `tick` the page still waits to catch up; with it, the departure it offered. */
export type PendingExit = {
  /** The departure's bytes, when the session wrote them. */
  readonly bytes?: Uint8Array;
  readonly room: string;
  /** The seat that leaves, when known. */
  readonly seat?: number;
  /** The departure's tick, once the farewell is safe. */
  readonly tick?: number;
};

/** Base64 of `bytes`. */
const toBase64 = (bytes: Uint8Array) => {
  let text = '';

  for (const byte of bytes) text += String.fromCodePoint(byte);

  return btoa(text);
};

/** The bytes of base64 `text`, or undefined for text that is not base64. */
const fromBase64 = (text: string) => {
  try {
    return Uint8Array.from(atob(text), (char) => char.codePointAt(0) ?? 0);
  } catch {
    return undefined;
  }
};

/** Whether `value` is a non-negative safe integer. */
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** The exit stored for `roomId`; an unreadable one is removed and reads as none. */
// spec: docs/specs/game/scenes/match.md#reconnecting
export const readPendingExit = (
  storage: RecordStorage,
  roomId: string
): PendingExit | undefined => {
  const key = PENDING_EXIT_KEY + roomId;
  const text = storage.getItem(key);

  if (text === null) {
    return undefined;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('room' in parsed) ||
    parsed.room !== roomId
  ) {
    storage.removeItem(key);

    return undefined;
  }

  const record = parsed as Record<string, unknown>;
  const bytes =
    typeof record.bytes === 'string' ? fromBase64(record.bytes) : undefined;

  return {
    room: roomId,
    ...(isCount(record.seat) ? { seat: record.seat } : {}),
    ...(isCount(record.tick) ? { tick: record.tick } : {}),
    ...(bytes === undefined ? {} : { bytes })
  };
};

/** Stores the exit of `exit.room`, replacing the one stored. */
// spec: docs/specs/game/scenes/match.md#reconnecting
export const writePendingExit = (storage: RecordStorage, exit: PendingExit) => {
  storage.setItem(
    PENDING_EXIT_KEY + exit.room,
    JSON.stringify({
      room: exit.room,
      ...(exit.seat === undefined ? {} : { seat: exit.seat }),
      ...(exit.tick === undefined ? {} : { tick: exit.tick }),
      ...(exit.bytes === undefined ? {} : { bytes: toBase64(exit.bytes) })
    })
  );
};

/**
 * Records that this device asked to leave `roomId` (Escape before the match scene listens, or a page that is not caught
 * up): an exit already stored, pending or ready with its bytes, is kept as it is. The match scene's net session picks
 * the intent up at `connect` and offers the departure once it is safe.
 */
// spec: docs/specs/game/scenes/match.md#reconnecting
export const requestPendingExit = (
  storage: RecordStorage,
  roomId: string,
  seat?: number
) => {
  if (readPendingExit(storage, roomId) === undefined) {
    writePendingExit(storage, {
      room: roomId,
      ...(seat === undefined ? {} : { seat })
    });
  }
};

/** Forgets the exit of `roomId`: the shell calls it once the server acknowledged the published departure. */
// spec: docs/specs/game/scenes/match.md#reconnecting
export const clearPendingExit = (storage: RecordStorage, roomId: string) => {
  storage.removeItem(PENDING_EXIT_KEY + roomId);
};
