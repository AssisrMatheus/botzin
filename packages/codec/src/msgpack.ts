import { addExtension, C1, Packr, Unpackr } from 'msgpackr';

const BIGINT = 1;
const MAP = 2;
const SET = 3;
const BUFFER = 4;
const TIMESTAMP = 0xff;
const FRAMED_TYPE = 0x7f;
// A transport may impose a smaller channel-specific limit before calling decode.
const MAX_FRAME_BYTES = 1024 * 1024;
// Same nesting limit as `@msgpack/msgpack`, which odinlite's bytes come from; also stops cyclic input.
const MAX_DEPTH = 100;
const EXTENSION_TYPES = 256;
const INT32_MIN = -0x80_00_00_00;
const UINT32_MAX = 0xff_ff_ff_ff;
const FIXEXT_MARKERS = {
  1: 0xd4,
  2: 0xd5,
  4: 0xd6,
  8: 0xd7,
  16: 0xd8
} as const;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
// `useRecords: false` keeps msgpackr from emitting its record/structure extension; `variableMapSize` writes the smallest
// map header, as odinlite does, instead of always map 16 (INV-NET-004: plain MessagePack).
const packer = new Packr({ useRecords: false, variableMapSize: true });
const unpacker = new Unpackr({
  int64AsType: 'number',
  mapsAsObjects: true,
  useRecords: false
});

/**
 * Bytes already framed as MessagePack, written verbatim. msgpackr picks different int64, bin and extension bytes than
 * odinlite's `@msgpack/msgpack`, so every such value is framed by hand and msgpackr only places the finished bytes.
 * msgpackr dispatches extensions by constructor, which is why this is a class.
 */
class Framed {
  readonly bytes: Uint8Array;

  /** Wraps finished MessagePack bytes. */
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }
}

/** Joins byte chunks into one array. */
const concat = (...chunks: readonly Uint8Array[]) => {
  const bytes = new Uint8Array(
    chunks.reduce((total, chunk) => total + chunk.length, 0)
  );
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }

  return bytes;
};

/** Writes a big-endian unsigned integer of the given width. */
const uint = (value: number, width: 1 | 2 | 4) => {
  const bytes = new Uint8Array(width);
  const view = new DataView(bytes.buffer);

  if (width === 1) view.setUint8(0, value);
  else if (width === 2) view.setUint16(0, value);
  else view.setUint32(0, value);

  return bytes;
};

/** Frames an extension the way `@msgpack/msgpack` does: fixext for 1, 2, 4, 8 and 16 bytes, else ext 8, 16 or 32. */
const frameExtension = (type: number, payload: Uint8Array) => {
  const { length } = payload;
  const fixed = FIXEXT_MARKERS[length as keyof typeof FIXEXT_MARKERS] as
    number | undefined;

  if (fixed !== undefined)
    return new Framed(concat(Uint8Array.of(fixed, type), payload));

  if (length < 0x1_00)
    return new Framed(
      concat(Uint8Array.of(0xc7), uint(length, 1), Uint8Array.of(type), payload)
    );

  if (length < 0x1_00_00)
    return new Framed(
      concat(Uint8Array.of(0xc8), uint(length, 2), Uint8Array.of(type), payload)
    );

  return new Framed(
    concat(Uint8Array.of(0xc9), uint(length, 4), Uint8Array.of(type), payload)
  );
};

/** Frames raw bytes as MessagePack bin 8, 16 or 32. */
const frameBinary = (payload: Uint8Array) => {
  const { length } = payload;

  if (length < 0x1_00)
    return new Framed(concat(Uint8Array.of(0xc4), uint(length, 1), payload));

  if (length < 0x1_00_00)
    return new Framed(concat(Uint8Array.of(0xc5), uint(length, 2), payload));

  return new Framed(concat(Uint8Array.of(0xc6), uint(length, 4), payload));
};

/** Frames a safe integer outside the 32-bit range as uint 64 or int 64, which msgpackr would write as float 64. */
const frameInt64 = (value: number) => {
  const bytes = new Uint8Array(9);
  const view = new DataView(bytes.buffer);

  if (value < 0) {
    bytes[0] = 0xd3;
    view.setBigInt64(1, BigInt(value));
  } else {
    bytes[0] = 0xcf;
    view.setBigUint64(1, BigInt(value));
  }

  return new Framed(bytes);
};

/** The `pack` hook as msgpackr calls it (pack.js, `extension.pack.call(this, value, allocate, pack)`). */
type PackHook = (
  framed: Framed,
  allocate: (size: number) => { position: number; target: Uint8Array }
) => void;

/** Writes the framed bytes verbatim into msgpackr's output buffer. */
const writeFramed: PackHook = (framed, allocate) => {
  const { position, target } = allocate(framed.bytes.length);

  target.set(framed.bytes, position);
};

addExtension({
  Class: Framed,
  // msgpackr's typings declare `pack(value)` returning bytes and omit `allocate`, which its runtime does pass; the
  // cast bridges that gap on our own function, not on data.
  pack: writeFramed as unknown as (value: Framed) => Uint8Array,
  // msgpackr insists on a non-zero type here, but never writes it: the bytes are already framed. The decoder table
  // below rejects this type on input like every other foreign one.
  type: FRAMED_TYPE
});

/** Replaces values msgpackr would encode differently from odinlite with pre-framed bytes, recursively. */
const wrap = (value: unknown, depth: number): unknown => {
  if (depth > MAX_DEPTH)
    throw new RangeError('MessagePack value is nested too deeply');

  if (value === undefined) return null;

  if (typeof value === 'bigint')
    return frameExtension(BIGINT, textEncoder.encode(String(value)));

  if (typeof value === 'number')
    return Number.isSafeInteger(value) &&
      (value > UINT32_MAX || value < INT32_MIN)
      ? frameInt64(value)
      : value;

  if (typeof value !== 'object' || value === null || value instanceof Date)
    return value;

  if (Array.isArray(value)) return wrapArray(value, depth);

  if (value instanceof Map)
    return frameExtension(MAP, packer.pack(wrap([...value], depth + 1)));

  if (value instanceof Set)
    return frameExtension(SET, packer.pack(wrap([...value], depth + 1)));

  if (value instanceof ArrayBuffer)
    return frameExtension(BUFFER, new Uint8Array(value));

  if (ArrayBuffer.isView(value))
    return frameBinary(
      new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    );

  return wrapObject(value, depth);
};

/**
 * Wraps an array's entries. Returns the array itself while no entry changed (msgpackr writes the same bytes for it),
 * so the common message of numbers, strings and plain objects is not copied (T-331).
 */
const wrapArray = (value: readonly unknown[], depth: number): unknown => {
  let copy: undefined | unknown[];

  for (let index = 0; index < value.length; index++) {
    const entry = value[index];
    const wrapped = wrap(entry, depth + 1);

    if (copy === undefined && wrapped !== entry) {
      copy = value.slice(0, index);
    }

    copy?.push(wrapped);
  }

  return copy ?? value;
};

/** Sets an own data property the way `Object.fromEntries` does, so a `__proto__` key stays a key. */
const define = (
  target: Record<string, unknown>,
  key: string,
  value: unknown
) => {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true
  });
};

/**
 * Wraps an object's own enumerable entries, in `Object.entries` order. A plain object whose entries all stay as they
 * are is returned itself; every other shape (a class instance, a changed entry) is rebuilt as a plain object as before.
 */
const wrapObject = (value: object, depth: number): unknown => {
  const plain =
    Object.getPrototypeOf(value) === Object.prototype ||
    Object.getPrototypeOf(value) === null;
  let copy: Record<string, unknown> | undefined = plain ? undefined : {};

  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;

    const entry = (value as Record<string, unknown>)[key];
    const wrapped = wrap(entry, depth + 1);

    if (copy === undefined && wrapped !== entry) {
      copy = {};

      for (const earlier in value) {
        if (earlier === key) break;

        if (Object.hasOwn(value, earlier))
          define(copy, earlier, (value as Record<string, unknown>)[earlier]);
      }
    }

    if (copy !== undefined) define(copy, key, wrapped);
  }

  return copy ?? value;
};

/**
 * Rejects what msgpackr decodes but `@msgpack/msgpack` refuses: the reserved 0xc1 byte (msgpackr returns its `C1`
 * sentinel) and a malformed timestamp (msgpackr returns an invalid `Date`). Also bounds the nesting depth.
 */
const validate = (value: unknown, depth: number): void => {
  if (depth > MAX_DEPTH)
    throw new RangeError('MessagePack value is nested too deeply');

  if (value === C1) throw new TypeError('Unrecognized MessagePack type byte');

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime()))
      throw new TypeError('Invalid MessagePack timestamp');
  } else if (value instanceof Map) {
    for (const [key, entry] of value) {
      validate(key, depth + 1);
      validate(entry, depth + 1);
    }
  } else if (value instanceof Set || Array.isArray(value)) {
    for (const entry of value) validate(entry, depth + 1);
  } else if (
    typeof value === 'object' &&
    value !== null &&
    !ArrayBuffer.isView(value) &&
    !(value instanceof ArrayBuffer)
  ) {
    for (const entry of Object.values(value)) validate(entry, depth + 1);
  }
};

/** Decodes a nested extension payload with the same decoder and limits. */
const unpackNested = (data: Uint8Array): unknown => unpacker.unpack(data);

/** Registers a decoder for one of this codec's extension types. */
const registerDecoder = (
  type: number,
  unpack: (data: Uint8Array) => unknown
) => {
  addExtension({ type, unpack });
};

// Every type except ours and the MessagePack timestamp must fail. msgpackr ships decoders for several (undefined,
// bigint, error, set, regexp, ...) and its table is global, so overwrite them all.
for (let type = 0; type < EXTENSION_TYPES; type++) {
  if (type !== TIMESTAMP && ![BIGINT, BUFFER, MAP, SET].includes(type))
    registerDecoder(type, () => {
      throw new TypeError('Unknown MessagePack extension');
    });
}

registerDecoder(BIGINT, (data) => BigInt(textDecoder.decode(data)));
registerDecoder(MAP, (data) => {
  const entries = unpackNested(data);

  if (
    !Array.isArray(entries) ||
    !entries.every(
      (entry: unknown) => Array.isArray(entry) && entry.length === 2
    )
  )
    throw new TypeError('Invalid Map extension');

  return new Map(entries as readonly (readonly [unknown, unknown])[]);
});
registerDecoder(SET, (data) => {
  const values = unpackNested(data);

  if (!Array.isArray(values)) throw new TypeError('Invalid Set extension');

  return new Set(values);
});
// `Uint8Array.from` copies even when msgpackr hands over a Node `Buffer`, whose `slice` is a view of the shared pool.
registerDecoder(BUFFER, (data) => Uint8Array.from(data).buffer);

/** Reports an invalid or oversized MessagePack frame. */
export class InvalidMessageError extends Error {
  readonly code = 'invalid-message' as const;
  readonly name = 'InvalidMessageError';

  /** Keeps the decoding failure available to callers. */
  constructor(cause: unknown) {
    super('Invalid MessagePack frame', { cause });
  }
}

/** Encodes a value with the shared wire extension table. */
export const encode = (value: unknown) =>
  new Uint8Array(packer.pack(wrap(value, 0)));

/** Decodes one bounded frame and rejects unknown extensions. */
export const decode = (bytes: ArrayBuffer | Uint8Array) => {
  if (bytes.byteLength > MAX_FRAME_BYTES)
    return new InvalidMessageError('Frame exceeds size limit');

  try {
    const value: unknown = unpacker.unpack(
      bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    );

    validate(value, 0);

    return { ok: true as const, value };
  } catch (cause: unknown) {
    return new InvalidMessageError(cause);
  }
};
