import { AssetParseError } from './reader.ts';

/** Reinterprets 32 raw bits as a float. */
const scratch = new DataView(new ArrayBuffer(4));

/**
 * Creates a bounds-checked bit cursor with Torque `BitStream` ordering: bytes in order, least significant bit first,
 * so `readInt(n)` returns the next `n` bits with the first bit as bit 0. Failures are sticky and returned as values,
 * like `createReader`.
 */
export const createBitReader = (bytes: Uint8Array) => {
  const totalBits = bytes.length * 8;
  let bit = 0;
  let failure: AssetParseError | undefined;

  /** Reads one bit, or fails once when the buffer ends (the engine sets the stream's error flag). */
  const readBit = () => {
    if (failure) {
      return 0;
    }

    if (bit >= totalBits) {
      failure = new AssetParseError(
        'truncated',
        `bit ${String(bit)} is past the ${String(totalBits)}-bit buffer`,
        bit >> 3
      );

      return 0;
    }

    const value = ((bytes[bit >> 3] ?? 0) >> (bit & 7)) & 1;

    bit += 1;

    return value;
  };

  const reader = {
    /** Current position in bits from the start of the buffer. */
    bitPosition: () => bit,
    /** Reads a 32-bit float stored as 32 raw bits (`BitStream::read(F32*)`). */
    f32: () => {
      scratch.setUint32(0, reader.readInt(32), true);

      return scratch.getFloat32(0, true);
    },
    /** Reports whether a read has already failed. */
    failed: () => failure !== undefined,
    /** Reads a flag bit (`BitStream::readFlag`). */
    readFlag: () => readBit() === 1,
    /** Reads an unsigned integer of `count` bits, 32 at most (`BitStream::readInt`). */
    readInt: (count: number) => {
      let value = 0;

      for (let index = 0; index < count; index++) {
        value += readBit() * 2 ** index;
      }

      return value;
    },
    /** Returns the first failure, or `undefined` while every read succeeded. */
    status: () => failure,
    /** Total bits in the buffer. */
    totalBits
  };

  return reader;
};

/** The cursor type bit-level parsers take. */
export type BitReader = ReturnType<typeof createBitReader>;
