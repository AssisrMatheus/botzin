import { type BitReader, createBitReader } from './bits.ts';
import { createStringReader } from './huffman.ts';
import { AssetParseError, type Reader, report } from './reader.ts';

/** Extra inputs some parsers need; the `.mv` string keys need the engine's Huffman frequency table. */
export type InspectContext = {
  /** `HuffmanProcessor::csm_charFreqs` of the engine that wrote the files. */
  readonly huffmanFrequencies?: readonly number[];
};

/** One entry of an actor's key list. */
export type MvKey = MvScriptKey | MvTransformKey;

/** A script run when playback passes its tick (`Actor` key type 2, vtable `0x720ea0`). */
export type MvScriptKey = {
  readonly kind: 'script';
  readonly script: string;
  readonly tick: number;
};

/** One actor's recording: the slot it plays in and its keys. */
export type MvTrack = {
  readonly keys: readonly MvKey[];
  /** Zero bits after the last key, always below 8. */
  readonly paddingBits: number;
  /** Index among the movie's actors (`Movie::addActor`, `0x499ca0`). */
  readonly slot: number;
};

/** A recorded position and rotation (`Actor` key type 1, vtable `0x720e3c`). */
export type MvTransformKey = {
  /** 0 interpolates position linearly, 1 along a Catmull-Rom spline (`Actor::advanceTime`, `0x473790`). */
  readonly interpolation: number;
  readonly kind: 'transform';
  readonly position: readonly [number, number, number];
  /** Quaternion `x, y, z, w`. */
  readonly rotation: readonly [number, number, number, number];
  /** Time in ticks; the engine multiplies by 32 for milliseconds. */
  readonly tick: number;
};

/** The only value of the first word seen in the 11 originals: how many actor records follow. */
const MV_VERSION = 1;

/** Bits of the key count (`Actor::readKeys`, `0x4736a0`: `readInt(0x10)`). */
const KEY_COUNT_BITS = 16;

/** Bits of the key type (`readInt(2)`). */
const KEY_TYPE_BITS = 2;

/** Bits of a key's tick (`0x4712b0`: `readInt(0x10)`). */
const TICK_BITS = 16;

/** Bits of the interpolation selector (`0x471320`: `readInt(2)`). */
const INTERPOLATION_BITS = 2;

/** `Actor` key factory ids (`0x4713d0`). */
const TRANSFORM_KEY = 1;
const SCRIPT_KEY = 2;

/** Milliseconds per tick: `Actor::advanceTime` scales the tick by `<< 5` (`0x472d90`). */
export const MS_PER_TICK = 32;

/** Reads `count` floats. */
const floats = (bits: BitReader, count: number) =>
  Array.from({ length: count }, () => bits.f32());

/** Decodes one actor's key list (`Actor::readKeys`, `0x4736a0`) from its bit-packed payload. */
const decodeKeys = (
  payload: Uint8Array,
  readString: ReturnType<typeof createStringReader> | undefined
) => {
  const bits = createBitReader(payload);
  const count = bits.readInt(KEY_COUNT_BITS);
  const keys: MvKey[] = [];

  for (let index = 0; index < count && !bits.failed(); index++) {
    const type = bits.readInt(KEY_TYPE_BITS);
    const tick = bits.readInt(TICK_BITS);

    if (type === TRANSFORM_KEY) {
      const [px = 0, py = 0, pz = 0] = floats(bits, 3);
      const [rx = 0, ry = 0, rz = 0, rw = 1] = floats(bits, 4);

      keys.push({
        interpolation: bits.readInt(INTERPOLATION_BITS),
        kind: 'transform',
        position: [px, py, pz],
        rotation: [rx, ry, rz, rw],
        tick
      });
    } else if (type === SCRIPT_KEY) {
      if (!readString) {
        return new AssetParseError(
          'bad-structure',
          'script key needs the Huffman frequency table (--exe)',
          bits.bitPosition() >> 3
        );
      }

      const script = readString.read(bits);

      if (script instanceof AssetParseError) {
        return script;
      }

      keys.push({ kind: 'script', script, tick });
    } else {
      return new AssetParseError(
        'bad-structure',
        `key type ${String(type)} is not 1 or 2`,
        bits.bitPosition() >> 3
      );
    }
  }

  const failure = bits.status();

  if (failure) {
    return failure;
  }

  const paddingBits = bits.totalBits - bits.bitPosition();

  // The writer stores (bitPosition + 7) >> 3 bytes of a zeroed buffer, so less than one byte of zeros remains.
  if (paddingBits >= 8) {
    return new AssetParseError(
      'bad-structure',
      `${String(paddingBits)} bits left after ${String(count)} keys`,
      payload.length
    );
  }

  for (let rest = paddingBits; rest > 0; rest--) {
    const lastByte = payload.at(-1) ?? 0;

    if ((lastByte >> (8 - rest)) & 1) {
      return new AssetParseError(
        'bad-structure',
        'padding bits after the last key are not zero',
        payload.length - 1
      );
    }
  }

  return { keys, paddingBits } as const;
};

/**
 * Decodes a `.mv` file to the last byte. Layout (`Movie::addActor` reads it at `0x499ca0`, `Movie::save` writes it at
 * `0x49a360`): `u32` record count, then per record `u32` slot, `u32` payload size and the payload, a `BitStream` that
 * `Actor::readKeys` (`0x4736a0`) parses.
 */
export const decodeMv = (reader: Reader, context: InspectContext = {}) => {
  const version = reader.u32();
  const headerError = reader.status();

  if (headerError) {
    return headerError;
  }

  if (version !== MV_VERSION) {
    return new AssetParseError(
      'unsupported-version',
      `MV record count is ${String(version)}, expected ${String(MV_VERSION)}`,
      0
    );
  }

  const readString = context.huffmanFrequencies
    ? createStringReader(context.huffmanFrequencies)
    : undefined;
  const tracks: MvTrack[] = [];

  for (let record = 0; record < version && !reader.failed(); record++) {
    const slot = reader.u32();
    const size = reader.u32();
    const start = reader.position();

    reader.skip(size);

    const failure = reader.status();

    if (failure) {
      return failure;
    }

    const decoded = decodeKeys(
      reader.bytes.subarray(start, start + size),
      readString
    );

    if (decoded instanceof AssetParseError) {
      return new AssetParseError(
        decoded.code,
        `record ${String(record)}: ${decoded.message}`,
        start + decoded.offset
      );
    }

    tracks.push({ ...decoded, slot });
  }

  if (reader.remaining() !== 0) {
    return new AssetParseError(
      'bad-structure',
      `${String(reader.remaining())} bytes after the last record`,
      reader.position()
    );
  }

  return tracks;
};

/** Parses a `.mv` file for the scan tables: decodes it fully and summarises every track. */
export const parseMv = (reader: Reader, context: InspectContext = {}) => {
  const tracks = decodeMv(reader, context);

  if (tracks instanceof AssetParseError) {
    return tracks;
  }

  const keys = tracks.flatMap((track) => track.keys);
  const transforms = keys.filter((key) => key.kind === 'transform');
  const scripts = keys.filter((key) => key.kind === 'script');
  const lastTick = Math.max(0, ...keys.map((key) => key.tick));

  return report('mv', String(tracks.length), {
    actors: tracks.length,
    durationMs: lastTick * MS_PER_TICK,
    interpolation: [...new Set(transforms.map((key) => key.interpolation))]
      .toSorted()
      .join(','),
    lastTick,
    paddingBits: tracks.map((track) => track.paddingBits).join(','),
    scriptKeys: scripts.length,
    scripts: scripts
      .map((key) => `${String(key.tick)}:${key.script}`)
      .join(' | '),
    slot: tracks.map((track) => track.slot).join(','),
    transformKeys: transforms.length
  });
};
