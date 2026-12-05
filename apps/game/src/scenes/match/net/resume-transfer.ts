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
  /** Missing members in the live host's checkpoint distributed to surviving seats. */
  readonly absent?: readonly number[];
  readonly bytes: Uint8Array;
  /** Connected members of the sender's continuing group before this join; zero on a new or offline page. */
  readonly continuing?: number;
  readonly id: number;
  /** Host of the continuing group before the reconnect. */
  readonly leader?: number;
  readonly prefix?: LossPrefix;
  readonly proof?: Uint8Array;
  readonly want: boolean;
};

/** A confirmed state hash and the matching immutable cut for every missing seat, in announcement order. */
type LossPrefix = {
  readonly boundaries: readonly number[];
  readonly hash: string;
  readonly tick: number;
};

/**
 * Splits one hand-over into its frames; `id` tells transfers apart, and `want` says this side still waits for the
 * other's. An empty hand-over is one empty part.
 */
// spec: docs/specs/game/scenes/match.md#reconnecting
export const resumeParts = (
  bytes: Uint8Array,
  id: number,
  want = false,
  continuing?: number,
  absent?: readonly number[],
  leader?: number,
  prefix?: LossPrefix,
  proof?: Uint8Array
): Uint8Array[] => {
  const width = proof ? RESUME_PART_BYTES / 2 : RESUME_PART_BYTES;
  const count = Math.max(
    1,
    Math.ceil(Math.max(bytes.length, proof?.length ?? 0) / width)
  );

  return Array.from({ length: count }, (_, index) =>
    encode({
      b: bytes.subarray(index * width, (index + 1) * width),
      ...(absent === undefined ? {} : { a: absent }),
      ...(continuing === undefined ? {} : { c: continuing }),
      ...(leader === undefined ? {} : { h: leader }),
      i: index,
      id,
      k: 'resume',
      n: count,
      ...(prefix ? { p: prefix } : {}),
      ...(proof
        ? { q: proof.subarray(index * width, (index + 1) * width) }
        : {}),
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
  let proofParts: Uint8Array[] = [];
  let count = 0;
  let want = false;
  let continuing: number | undefined;
  let leader: number | undefined;
  let prefix: LossPrefix | undefined;
  let absent: readonly number[] | undefined;

  /** Forgets the unfinished transfer. */
  const reset = () => {
    id = undefined;
    parts = [];
    proofParts = [];
    count = 0;
  };

  /** Takes one decoded part; returns the whole hand-over once its last part arrived. */
  const add = (part: unknown): ReceivedHandOver | undefined => {
    if (typeof part !== 'object' || part === null) {
      return undefined;
    }

    const {
      a,
      b,
      c,
      h,
      i,
      id: partId,
      n,
      p,
      q,
      w
    } = part as Record<string, unknown>;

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
      absent =
        Array.isArray(a) &&
        a.length > 0 &&
        a.length <= 9 &&
        a.every((seat: unknown) => isCount(seat) && seat < 10)
          ? (a as number[])
          : undefined;
      prefix = undefined;
      if (absent && typeof p === 'object' && p !== null) {
        const { boundaries, hash, tick } = p as Record<string, unknown>;
        if (
          Array.isArray(boundaries) &&
          boundaries.length === absent.length &&
          boundaries.every(isCount) &&
          typeof hash === 'string' &&
          /^[a-f0-9]{16}$/u.test(hash) &&
          isCount(tick)
        )
          prefix = { boundaries: boundaries, hash, tick };
      }
      leader = isCount(h) && h < 10 ? h : undefined;
      continuing = isCount(c) && c <= 10 ? c : undefined;
    }

    if (i !== parts.length || n !== count) {
      reset();

      return undefined;
    }

    parts.push(b);
    if (q instanceof Uint8Array) proofParts.push(q);

    if (parts.length < count) {
      return undefined;
    }

    /** Joins one ordered byte stream, including empty pieces from a shorter companion stream. */
    const assemble = (list: readonly Uint8Array[]) => {
      const whole = new Uint8Array(
        list.reduce((total, piece) => total + piece.length, 0)
      );
      let offset = 0;
      for (const piece of list) {
        whole.set(piece, offset);
        offset += piece.length;
      }
      return whole;
    };
    const received = {
      ...(leader === undefined ? {} : { leader }),
      ...(absent === undefined ? {} : { absent }),
      ...(prefix ? { prefix } : {}),
      ...(proofParts.length === count ? { proof: assemble(proofParts) } : {}),
      bytes: assemble(parts),
      id: partId,
      want,
      ...(continuing === undefined ? {} : { continuing })
    };

    reset();

    return received;
  };

  return { add, reset };
};
