import {
  AssetParseError,
  createReader,
  type Reader
} from '@botzin/asset-headers/reader';

import { readSequenceRecord } from './sequence-record.ts';

/** Stock TGE 1.4 `TSShape::smVersion`. */
const STOCK_VERSION = 24;

/** First DSQ version with the per-kind node-state arrays (stock `importSequences`, `smReadVersion > 21`). */
const NODE_STATE_ARRAYS_VERSION = 22;

/** Fails the reader, and returns 0, when `count` elements would not fit in the rest of the file. */
const fit = (reader: Reader, count: number, elementBytes: number) => {
  if (count < 0 || count * elementBytes > reader.remaining()) {
    reader.fail(
      'bad-structure',
      `${String(count)} elements of ${String(elementBytes)} bytes do not fit in the file`
    );

    return 0;
  }

  return count;
};

/** Reads `requested` little-endian floats. */
const floats = (reader: Reader, requested: number) => {
  const values = new Float32Array(fit(reader, requested, 4));

  for (let index = 0; index < values.length; index++) {
    values[index] = reader.f32();
  }

  return values;
};

/** Reads `requested` signed 16-bit integers. */
const shorts = (reader: Reader, requested: number) => {
  const values = new Int16Array(fit(reader, requested, 2));

  for (let index = 0; index < values.length; index++) {
    values[index] = (reader.u16() << 16) >> 16;
  }

  return values;
};

/**
 * Parses a DSQ file (stock `TSShape::importSequences`): the names of the nodes it animates, its own node-state
 * arrays, one or more sequence records and its triggers. Records index into this file's arrays, so a DSQ is
 * self-contained until its node names are matched to a shape.
 */
export const parseDsq = (bytes: Uint8Array) => {
  const reader = createReader(bytes);
  const version = reader.u32();

  if (version < NODE_STATE_ARRAYS_VERSION || version > STOCK_VERSION) {
    return new AssetParseError(
      'unsupported-version',
      `DSQ version ${String(version)} is outside ${String(NODE_STATE_ARRAYS_VERSION)}..${String(STOCK_VERSION)}`,
      0
    );
  }

  const nodeCount = reader.i32();
  const nodeNames: string[] = [];

  for (let index = 0; index < nodeCount && !reader.failed(); index++) {
    nodeNames.push(reader.nameS32());
  }

  reader.i32(); // legacy size, unused by the engine
  reader.i32(); // object count of the source shape

  const nodeRotations = shorts(reader, reader.i32() * 4);
  const nodeTranslations = floats(reader, reader.i32() * 3);
  const uniformScales = floats(reader, reader.i32());
  const alignedScales = floats(reader, reader.i32() * 3);
  const arbitraryCount = reader.i32();
  const arbitraryRotations = shorts(reader, arbitraryCount * 4);
  const arbitraryFactors = floats(reader, arbitraryCount * 3);
  const groundCount = reader.i32();
  const groundTranslations = floats(reader, groundCount * 3);
  const groundRotations = shorts(reader, groundCount * 4);

  reader.i32(); // object states, always empty

  const sequenceCount = reader.i32();
  const sequences: {
    name: string;
    record: ReturnType<typeof readSequenceRecord>;
  }[] = [];

  for (let index = 0; index < sequenceCount && !reader.failed(); index++) {
    const name = reader.nameS32();

    sequences.push({ name, record: readSequenceRecord(reader, version) });
  }

  const triggerCount = fit(reader, reader.i32(), 8);
  const triggerWords = new Int32Array(triggerCount * 2);

  for (let index = 0; index < triggerWords.length; index++) {
    triggerWords[index] = reader.i32();
  }

  const failure = reader.status();

  if (failure) {
    return failure;
  }

  if (reader.remaining() > 0) {
    return new AssetParseError(
      'bad-structure',
      `${String(reader.remaining())} unread bytes after the last record`,
      reader.position()
    );
  }

  return {
    alignedScales,
    arbitraryFactors,
    arbitraryRotations,
    groundRotations,
    groundTranslations,
    nodeNames,
    nodeRotations,
    nodeTranslations,
    ok: true as const,
    sequences,
    triggerWords,
    uniformScales,
    version
  };
};

/** A parsed DSQ file. */
export type Dsq = Exclude<ReturnType<typeof parseDsq>, AssetParseError>;
