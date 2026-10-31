import { AssetParseError, type Reader, report } from './reader.ts';
import { readSequence, SEQUENCE_LAYOUT_VERSION } from './sequence.ts';

/** Stock TGE 1.4 `TSShape::smVersion`. */
const STOCK_DTS_VERSION = 24;

/** Bytes per element of a `Quat16` rotation (four S16) and of a `Point3F`. */
const QUAT16_BYTES = 8;
const POINT3F_BYTES = 12;

/** Element sizes of the v22+ node-state arrays: rotation, translation, uniform, aligned, arbitrary-scale rotation. */
const NODE_ARRAYS = [
  QUAT16_BYTES,
  POINT3F_BYTES,
  4,
  POINT3F_BYTES,
  QUAT16_BYTES
] as const;

/** Parses a DSQ file (stock `TSShape::importSequences`): node names, shared keyframes, sequences, triggers. */
export const parseDsq = (reader: Reader) => {
  const version = reader.u32();

  const headerError = reader.status();

  if (headerError) {
    return headerError;
  }

  if (version > STOCK_DTS_VERSION || version < SEQUENCE_LAYOUT_VERSION) {
    return new AssetParseError(
      'unsupported-version',
      `DSQ version ${String(version)} is outside the parsed range ${String(SEQUENCE_LAYOUT_VERSION)}..${String(STOCK_DTS_VERSION)}`,
      0
    );
  }

  const nodes = reader.i32();

  for (let index = 0; index < nodes && !reader.failed(); index++) {
    reader.nameS32();
  }

  reader.i32(); // legacy size, unused by the engine
  reader.i32(); // object count of the source shape

  const stateCounts: number[] = [];

  for (const elementBytes of NODE_ARRAYS) {
    const count = reader.i32();

    stateCounts.push(count);
    reader.skipArray(count, elementBytes, 'node states');
  }

  // arbitrary-scale factors reuse the arbitrary-scale rotation count
  reader.skipArray(
    stateCounts[4] ?? 0,
    POINT3F_BYTES,
    'arbitrary scale factors'
  );

  const groundFrames = reader.i32();

  reader.skipArray(
    groundFrames,
    POINT3F_BYTES + QUAT16_BYTES,
    'ground transforms'
  );
  reader.i32(); // object states, always empty

  const sequenceCount = reader.i32();
  const names: string[] = [];
  let seconds = 0;

  for (let index = 0; index < sequenceCount && !reader.failed(); index++) {
    names.push(reader.nameS32());
    seconds += readSequence(reader, version).duration;
  }

  const triggers = reader.i32();

  reader.skipArray(triggers, 8, 'triggers');

  const error = reader.status();

  if (error) {
    return error;
  }

  if (reader.remaining() > 0) {
    return new AssetParseError(
      'bad-structure',
      `${String(reader.remaining())} unread bytes after the last record`,
      reader.position()
    );
  }

  return report('dsq', String(version), {
    groundFrames,
    nodes,
    rotations: stateCounts[0] ?? 0,
    seconds: Number(seconds.toFixed(3)),
    sequenceNames: names.join(','),
    sequences: sequenceCount,
    translations: stateCounts[1] ?? 0,
    triggers
  });
};
