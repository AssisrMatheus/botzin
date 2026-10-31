import { createReader } from '@botzin/asset-headers/reader';

/** Bytes per DTS memory-buffer word; `sizeMemBuffer`, `start16` and `start8` are all counted in these. */
const WORD_BYTES = 4;

type Cursor = ReturnType<typeof createReader>;

/** Fails the cursor, and returns 0, when `count` elements would not fit in what is left of the stream. */
const checkedCount = (cursor: Cursor, count: number, elementBytes: number) => {
  if (count < 0 || count * elementBytes > cursor.remaining()) {
    cursor.fail(
      'bad-structure',
      `${String(count)} elements of ${String(elementBytes)} bytes do not fit in the stream`
    );

    return 0;
  }

  return count;
};

/** Reads `count` little-endian floats from a cursor. */
const readFloats = (reader: Cursor, requested: number) => {
  const count = checkedCount(reader, requested, 4);
  const values = new Float32Array(count);

  for (let index = 0; index < count && !reader.failed(); index++) {
    values[index] = reader.f32();
  }

  return values;
};

/** Reads `count` signed 32-bit integers from a cursor. */
const readInts = (reader: Cursor, requested: number) => {
  const count = checkedCount(reader, requested, 4);
  const values = new Int32Array(count);

  for (let index = 0; index < count && !reader.failed(); index++) {
    values[index] = reader.i32();
  }

  return values;
};

/**
 * Splits a TSShape memory buffer into its three streams, like stock `TSShapeAlloc` in read mode: 32-bit words
 * `[0, start16)`, 16-bit words `[start16, start8)` and bytes from `start8`. Each stream has its own cursor, so
 * the shape reader consumes them independently and `guard` checks all three move in step.
 */
export const createStreams = (
  buffer: Uint8Array,
  start16: number,
  start8: number
) => {
  const stream32 = createReader(buffer.subarray(0, start16 * WORD_BYTES));
  const stream16 = createReader(
    buffer.subarray(start16 * WORD_BYTES, start8 * WORD_BYTES)
  );
  const stream8 = createReader(buffer.subarray(start8 * WORD_BYTES));
  let nextGuard = 0;

  /** Reads one signed 16-bit value from the 16-bit stream. */
  const s16 = () => (stream16.u16() << 16) >> 16;

  /** Checks the incrementing guard value that every section ends with, in all three streams. */
  const guard = () => {
    const found = [stream32.u32(), stream16.u16(), stream8.u8()];
    const wanted = [nextGuard, nextGuard & 0xffff, nextGuard & 0xff];

    // the 16- and 8-bit guards are stored in S16 and S8, so they wrap
    if (
      !stream32.failed() &&
      found.some((value, index) => value !== wanted[index])
    ) {
      stream32.fail(
        'bad-structure',
        `guard ${String(nextGuard)}: streams hold ${found.join('/')}`,
        stream32.position()
      );
    }

    nextGuard++;
  };

  return {
    /** Reads `count` unsigned 8-bit values. */
    bytes: (requested: number) => {
      const count = checkedCount(stream8, requested, 1);
      const values = new Uint8Array(count);

      for (let index = 0; index < count && !stream8.failed(); index++) {
        values[index] = stream8.u8();
      }

      return values;
    },
    /** Reads a 32-bit float from the 32-bit stream. */
    f32: () => stream32.f32(),
    /** Reads `count` floats from the 32-bit stream. */
    floats: (count: number) => readFloats(stream32, count),
    guard,
    /** Reads a signed integer from the 32-bit stream. */
    i32: () => stream32.i32(),
    /** Reads `count` signed integers from the 32-bit stream. */
    ints: (count: number) => readInts(stream32, count),
    s16,
    /** Reads `count` signed 16-bit values. */
    shorts: (requested: number) => {
      const count = checkedCount(stream16, requested, 2);
      const values = new Int16Array(count);

      for (let index = 0; index < count && !stream16.failed(); index++) {
        values[index] = s16();
      }

      return values;
    },
    /** Returns the first failure across the three streams. */
    status: () => stream32.status() ?? stream16.status() ?? stream8.status(),
    stream8,
    /** Reads a byte from the byte stream. */
    u8: () => stream8.u8()
  };
};
