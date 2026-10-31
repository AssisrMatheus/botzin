import {
  AssetParseError,
  createReader,
  type Reader,
  report
} from './reader.ts';
import { readSequence, SEQUENCE_LAYOUT_VERSION } from './sequence.ts';

/** Stock TGE 1.4 `TSShape::smVersion`; the newest DTS the engine reads. */
const STOCK_DTS_VERSION = 24;

/** First DTS version that uses the memory-buffer layout; older files go through `readOldShape`. */
const BUFFER_LAYOUT_VERSION = 19;

/** The version lives in the low byte of the first word; the exporter version in the high 16 bits. */
const VERSION_MASK = 0xff;
const EXPORTER_SHIFT = 16;

/** Reads the leading S32 counts of the memory buffer (stock `TSShape::assembleShape`). */
const readCounts = (reader: Reader, version: number) => {
  const counts: Record<string, number> = {};

  counts.nodes = reader.i32();
  counts.objects = reader.i32();
  counts.decals = reader.i32();
  counts.subShapes = reader.i32();
  counts.iflMaterials = reader.i32();

  reader.skip(version < 22 ? 4 : 5 * 4); // node rotation/translation/scale counts
  reader.skip(version > 23 ? 4 : 0); // numGroundFrames

  counts.objectStates = reader.i32();
  counts.decalStates = reader.i32();
  counts.triggers = reader.i32();
  counts.details = reader.i32();
  counts.meshes = reader.i32();

  return counts;
};

/** Reads the `TSMaterialList` tail: names, then per-material flag and map arrays. */
const readMaterials = (reader: Reader, version: number) => {
  const listVersion = reader.u8();
  const count = reader.u32();
  const names: string[] = [];

  for (let index = 0; index < count && !reader.failed(); index++) {
    names.push(reader.nameU8());
  }

  // flags, reflectance, bump, detail maps (v>=5), detail scales (v>11), reflection amounts (v>20)
  const arrays =
    1 +
    (version >= 5 ? 3 : 0) +
    (version > 11 ? 1 : 0) +
    (version > 20 ? 1 : 0);

  reader.skipArray(count, 4 * arrays, 'TSMaterialList arrays');

  return { listVersion, names };
};

/** Parses a DTS file's header, memory-buffer counts, sequences and material list. */
export const parseDts = (reader: Reader) => {
  const word = reader.u32();
  const version = word & VERSION_MASK;
  const exporterVersion = word >>> EXPORTER_SHIFT;

  const headerError = reader.status();

  if (headerError) {
    return headerError;
  }

  if (version > STOCK_DTS_VERSION) {
    return new AssetParseError(
      'unsupported-version',
      `DTS version ${String(version)} is newer than stock TGE (${String(STOCK_DTS_VERSION)})`,
      0
    );
  }

  if (version < BUFFER_LAYOUT_VERSION) {
    // `readOldShape` layout: only the version word is validated here.
    return report('dts', String(version), {
      exporter: exporterVersion,
      layout: 'old (readOldShape), body not parsed'
    });
  }

  const sizeMemBuffer = reader.u32();
  const start16 = reader.u32();
  const start8 = reader.u32();

  if (start16 > start8 || start8 > sizeMemBuffer) {
    return new AssetParseError(
      'bad-structure',
      `buffer starts out of order: start16=${String(start16)} start8=${String(start8)} size=${String(sizeMemBuffer)}`,
      4
    );
  }

  const bufferStart = reader.position();

  reader.skipArray(sizeMemBuffer, 4, 'memory buffer');

  // The counts sit at the start of the memory buffer; reading them through a window keeps the main cursor
  // at the end of the buffer, where the sequence table begins.
  const window = createReader(
    reader.bytes.subarray(bufferStart, bufferStart + sizeMemBuffer * 4)
  );
  const counts = readCounts(window, version);
  const countsError = window.status() ?? reader.status();

  if (countsError) {
    return countsError;
  }

  const sequenceCount = reader.i32();
  let animatedSeconds = 0;

  if (version >= SEQUENCE_LAYOUT_VERSION) {
    for (let index = 0; index < sequenceCount && !reader.failed(); index++) {
      reader.i32(); // nameIndex
      animatedSeconds += readSequence(reader, version).duration;
    }
  } else if (sequenceCount !== 0) {
    return new AssetParseError(
      'unsupported-version',
      `sequence records of DTS v${String(version)} are not parsed`,
      reader.position()
    );
  }

  const materials = readMaterials(reader, version);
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

  return report('dts', String(version), {
    ...counts,
    animatedSeconds: Number(animatedSeconds.toFixed(3)),
    bufferDwords: sizeMemBuffer,
    exporter: exporterVersion,
    materialListVersion: materials.listVersion,
    materials: materials.names.length,
    sequences: sequenceCount
  });
};
