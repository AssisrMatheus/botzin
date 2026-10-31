import { type Reader } from '@botzin/asset-headers/reader';

/** Sequence flag bits (stock `TSShape::Sequence`, `ts/tsShape.h`). */
export const SEQUENCE_FLAGS = {
  aligned: 1 << 1,
  arbitrary: 1 << 2,
  blend: 1 << 3,
  cyclic: 1 << 4,
  makePath: 1 << 5,
  uniform: 1 << 0
} as const;

/** First version whose sequence record carries flags and per-kind scale bases. */
const FLAGS_VERSION = 22;

/** First version without the obsolete object-membership and node-static sets (stock reads them below 17). */
const NO_OBSOLETE_SETS_VERSION = 17;

/** Stock caps a membership set at `MAX_TS_SET_DWORDS` dwords; a larger count means a corrupt record. */
const MAX_SET_DWORDS = 64;

const BITS_PER_DWORD = 32;

/** Reads a `TSIntegerSet` as the ascending list of its set bit indices. */
const readIntegerSet = (reader: Reader) => {
  reader.i32(); // numInts, ignored by stock `TSIntegerSet::read`

  const dwords = reader.i32();

  if (dwords < 0 || dwords > MAX_SET_DWORDS) {
    reader.fail('bad-structure', `integer set of ${String(dwords)} dwords`);

    return [];
  }

  const members: number[] = [];

  for (let word = 0; word < dwords && !reader.failed(); word++) {
    const bits = reader.u32();

    for (let bit = 0; bit < BITS_PER_DWORD; bit++) {
      if ((bits >>> bit) & 1) {
        members.push(word * BITS_PER_DWORD + bit);
      }
    }
  }

  return members;
};

/**
 * Reads the part of a `TSShape::Sequence` record after the name (stock `Sequence::read`, `tsShapeOldRead.cc`),
 * for versions 17 and newer. Earlier versions keep keyframes in a separate table this converter does not read.
 */
export const readSequenceRecord = (reader: Reader, version: number) => {
  const modern = version >= FLAGS_VERSION;
  let flags = modern ? reader.u32() : 0;
  const numKeyframes = reader.i32();
  const duration = reader.f32();

  if (!modern) {
    flags |= reader.u8() ? SEQUENCE_FLAGS.blend : 0;
    flags |= reader.u8() ? SEQUENCE_FLAGS.cyclic : 0;
    flags |= reader.u8() ? SEQUENCE_FLAGS.makePath : 0;
  }

  const priority = reader.i32();
  const firstGroundFrame = reader.i32();
  const numGroundFrames = reader.i32();
  const baseRotation = reader.i32();
  const baseTranslation = modern ? reader.i32() : baseRotation;
  const baseScale = modern ? reader.i32() : 0;
  const baseObjectState = reader.i32();
  const baseDecalState = reader.i32();
  const firstTrigger = reader.i32();
  const numTriggers = reader.i32();
  const toolBegin = reader.f32();
  const rotationMatters = readIntegerSet(reader);
  const translationMatters = modern ? readIntegerSet(reader) : rotationMatters;
  const scaleMatters = modern ? readIntegerSet(reader) : [];

  if (version < NO_OBSOLETE_SETS_VERSION) {
    readIntegerSet(reader);
  }

  const decalMatters = readIntegerSet(reader);
  const iflMatters = readIntegerSet(reader);
  const visMatters = readIntegerSet(reader);
  const frameMatters = readIntegerSet(reader);
  const matFrameMatters = readIntegerSet(reader);

  return {
    baseDecalState,
    baseObjectState,
    baseRotation,
    baseScale,
    baseTranslation,
    decalMatters,
    duration,
    firstGroundFrame,
    firstTrigger,
    flags,
    frameMatters,
    iflMatters,
    matFrameMatters,
    numGroundFrames,
    numKeyframes,
    numTriggers,
    priority,
    rotationMatters,
    scaleMatters,
    toolBegin,
    translationMatters,
    visMatters
  };
};

/** One parsed sequence record, before its name is resolved. */
export type SequenceRecord = ReturnType<typeof readSequenceRecord>;
