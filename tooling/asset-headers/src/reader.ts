/** The reason a parse stopped, carried by every `AssetParseError`. */
export type AssetParseErrorCode =
  'bad-structure' | 'truncated' | 'unknown-format' | 'unsupported-version';

/** Indicates that a file is not a valid instance of the format its extension claims. */
export class AssetParseError extends Error {
  readonly name = 'AssetParseError';

  /** Creates the failure for one offset in one file. */
  constructor(
    readonly code: AssetParseErrorCode,
    message: string,
    readonly offset: number
  ) {
    super(message);
  }
}

/** Upper bound for a length-prefixed name, mirroring the engine's 256-byte name buffers. */
const MAX_NAME_LENGTH = 255;

/**
 * Creates a bounds-checked little-endian reader. Like Torque's `Stream::getStatus()`, a failed read is sticky: it
 * records the first `AssetParseError`, returns zero from then on and never throws. Callers check `status()` at
 * checkpoints, so loops over untrusted counts must also test `failed()`.
 */
export const createReader = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let position = 0;
  let failure: AssetParseError | undefined;

  /** Records the first failure only, so the earliest offset is reported. */
  const fail = (
    code: AssetParseErrorCode,
    message: string,
    offset = position
  ) => {
    failure ??= new AssetParseError(code, message, offset);

    return 0;
  };

  /** Reads one fixed-size value, or fails when the file ends first. */
  const take = (size: number, read: (offset: number) => number) => {
    if (failure) {
      return 0;
    }

    if (position + size > bytes.length) {
      return fail(
        'truncated',
        `need ${String(size)} bytes at offset ${String(position)}, file has ${String(bytes.length)}`
      );
    }

    const value = read(position);

    position += size;

    return value;
  };

  /** Skips `count * elementSize` bytes, failing before the multiplication can overflow the file. */
  const skipArray = (count: number, elementSize: number, what: string) => {
    if (failure) {
      return;
    }

    if (count < 0 || count * elementSize > bytes.length - position) {
      fail(
        'bad-structure',
        `${what}: ${String(count)} elements of ${String(elementSize)} bytes do not fit in the file`
      );

      return;
    }

    position += count * elementSize;
  };

  /** Reads `length` bytes as Latin-1 text. */
  const text = (length: number) => {
    if (failure) {
      return '';
    }

    if (length < 0 || position + length > bytes.length) {
      fail(
        'truncated',
        `string of ${String(length)} bytes at offset ${String(position)} runs past the end`
      );

      return '';
    }

    const value = new TextDecoder('latin1').decode(
      bytes.subarray(position, position + length)
    );

    position += length;

    return value;
  };

  const reader = {
    bytes,
    /** Reads a 32-bit float. */
    f32: () => take(4, (offset) => view.getFloat32(offset, true)),
    fail,
    /** Reports whether a read has already failed. */
    failed: () => failure !== undefined,
    /** Reads a signed 32-bit integer. */
    i32: () => take(4, (offset) => view.getInt32(offset, true)),
    /** Reads a string prefixed by a signed 32-bit length (TSShape names). */
    nameS32: () => {
      const length = reader.i32();

      return length > MAX_NAME_LENGTH
        ? (fail(
            'bad-structure',
            `name length ${String(length)} exceeds ${String(MAX_NAME_LENGTH)}`
          ),
          '')
        : text(length);
    },
    /** Reads a string prefixed by one length byte (`Stream::writeString`). */
    nameU8: () => text(reader.u8()),
    /** Current offset from the start of the file. */
    position: () => position,
    /** Bytes left after the current offset. */
    remaining: () => bytes.length - position,
    /** Skips `size` bytes. */
    skip: (size: number) => {
      skipArray(size, 1, 'skip');
    },
    skipArray,
    /** Returns the first failure, or `undefined` while every read succeeded. */
    status: () => failure,
    text,
    /** Reads an unsigned byte. */
    u8: () => take(1, (offset) => view.getUint8(offset)),
    /** Reads an unsigned 16-bit integer. */
    u16: () => take(2, (offset) => view.getUint16(offset, true)),
    /** Reads an unsigned 32-bit integer. */
    u32: () => take(4, (offset) => view.getUint32(offset, true))
  };

  return reader;
};

/** A format parser's success value: the version label plus the facts it printed. */
export type AssetReport = {
  readonly fields: Readonly<Record<string, number | string>>;
  readonly format: string;
  readonly ok: true;
  readonly version: string;
};

/** The cursor type every format parser takes. */
export type Reader = ReturnType<typeof createReader>;

/** Builds the success value so every parser returns the same shape. */
export const report = (
  format: string,
  version: string,
  fields: Readonly<Record<string, number | string>>
) => ({ fields, format, ok: true as const, version }) satisfies AssetReport;
