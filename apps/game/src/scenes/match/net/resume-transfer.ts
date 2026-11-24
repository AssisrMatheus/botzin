// The resume hand-over on the wire (spec: match.md, "Reconnecting"): the module's hand-over bytes split into parts
// small enough for the reliable channel (`MAX_FRAME_BYTES.reliable`), each a MessagePack frame (INV-NET-004)
// `{ k: 'resume', id, i, n, b, w }`, and put back together in order on the other side. `w` says the sender still
// waits for the receiver's hand-over, so a receiver that already finished answers with its own. The bytes are the module's; this
// file never looks inside them (INV-STRUCTURE-005).
import { encode } from '@botzin/codec/msgpack';

/** The most hand-over bytes one part carries, well under the reliable channel's 256 KiB frame cap. */
export const RESUME_PART_BYTES = 128 * 1024;

/** A whole hand-over as received: its bytes, its transfer id and whether its sender still waits for ours. */
export type ReceivedHandOver = {
  readonly bytes: Uint8Array;
  readonly id: number;
  readonly want: boolean;
};

/**
 * Splits one hand-over into its frames; `id` tells transfers apart, and `want` says this side still waits for the
 * other's. An empty hand-over is one empty part.
 */
// spec: docs/specs/game/scenes/match.md#reconnecting
export const resumeParts = (
  bytes: Uint8Array,
  id: number,
  want = false
): Uint8Array[] => {
  const count = Math.max(1, Math.ceil(bytes.length / RESUME_PART_BYTES));

  return Array.from({ length: count }, (_, index) =>
    encode({
      b: bytes.subarray(
        index * RESUME_PART_BYTES,
        (index + 1) * RESUME_PART_BYTES
      ),
      i: index,
      id,
      k: 'resume',
      n: count,
      w: want
    })
  );
};

/** Whether `value` is a non-negative safe integer. */
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/**
 * Puts hand-overs back together from their parts (the reliable channel keeps their order). A part of a newer
 * transfer drops the unfinished one; a part out of order or malformed drops the transfer it belongs to.
 */
// spec: docs/specs/game/scenes/match.md#reconnecting
export const createResumeAssembler = () => {
  let id: number | undefined;
  let parts: Uint8Array[] = [];
  let count = 0;
  let want = false;

  /** Forgets the unfinished transfer. */
  const reset = () => {
    id = undefined;
    parts = [];
    count = 0;
  };

  /** Takes one decoded part; returns the whole hand-over once its last part arrived. */
  const add = (part: unknown): ReceivedHandOver | undefined => {
    if (typeof part !== 'object' || part === null) {
      return undefined;
    }

    const { b, i, id: partId, n, w } = part as Record<string, unknown>;

    if (
      !(b instanceof Uint8Array) ||
      !isCount(i) ||
      !isCount(n) ||
      n === 0 ||
      !isCount(partId)
    ) {
      reset();

      return undefined;
    }

    if (partId !== id) {
      reset();
      id = partId;
      count = n;
      want = w === true;
    }

    if (i !== parts.length || n !== count) {
      reset();

      return undefined;
    }

    parts.push(b);

    if (parts.length < count) {
      return undefined;
    }

    const whole = new Uint8Array(
      parts.reduce((total, piece) => total + piece.length, 0)
    );
    let offset = 0;

    for (const piece of parts) {
      whole.set(piece, offset);
      offset += piece.length;
    }

    const received = { bytes: whole, id: partId, want };

    reset();

    return received;
  };

  return { add, reset };
};
