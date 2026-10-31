import { skipIntegerSet } from './integer-set.ts';
import { type Reader } from './reader.ts';

/** First TSShape version that wrote per-sequence scale and flags (stock `TSShape::Sequence::read`). */
export const SEQUENCE_LAYOUT_VERSION = 22;

/**
 * Four-byte fields between `duration` and the integer sets in a v22+ record: priority, firstGroundFrame,
 * numGroundFrames, baseRotation, baseTranslation, baseScale, baseObjectState, baseDecalState, firstTrigger,
 * numTriggers, toolBegin.
 */
const SEQUENCE_TAIL_FIELDS = 11;

/** Skips one v22+ `TSShape::Sequence` record (stock `tsShapeOldRead.cc`), returning its duration and keyframe count. */
export const readSequence = (reader: Reader, version: number) => {
  reader.u32(); // flags

  const numKeyframes = reader.i32();
  const duration = reader.f32();

  reader.skip(SEQUENCE_TAIL_FIELDS * 4);

  // rotation, translation, scale; decal (> v10), ifl (> v5), vis, frame, matFrame
  const sets = 3 + (version > 10 ? 1 : 0) + (version > 5 ? 1 : 0) + 3;

  for (let index = 0; index < sets && !reader.failed(); index++) {
    skipIntegerSet(reader);
  }

  return { duration, numKeyframes };
};
