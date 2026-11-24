// The resume hand-over on the wire (spec: match.md, "Reconnecting"): the module's hand-over bytes split into parts
// small enough for the reliable channel (`MAX_FRAME_BYTES.reliable`), each a MessagePack frame (INV-NET-004)
// `{ k: 'resume', id, i, n, b }`, and put back together in order on the other side. The bytes are the module's; this
// file never looks inside them (INV-STRUCTURE-005).
import { encode } from '@botzin/codec/msgpack';

/** The most hand-over bytes one part carries, well under the reliable channel's 256 KiB frame cap. */
export const RESUME_PART_BYTES = 128 * 1024;

/** Splits one hand-over into its frames; `id` tells transfers apart. An empty hand-over is one empty part. */
// spec: docs/specs/game/scenes/match.md#reconnecting
export const resumeParts = (bytes: Uint8Array, id: number): Uint8Array[] => {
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
      n: count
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

  /** Forgets the unfinished transfer. */
  const reset = () => {
    id = undefined;
    parts = [];
    count = 0;
  };

  /** Takes one decoded part; returns the whole hand-over once its last part arrived. */
  const add = (part: unknown): Uint8Array | undefined => {
    if (typeof part !== 'object' || part === null) {
      return undefined;
    }

    const { b, i, id: partId, n } = part as Record<string, unknown>;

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

    reset();

    return whole;
  };

  return { add, reset };
};
