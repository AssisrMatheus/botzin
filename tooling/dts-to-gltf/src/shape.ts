import {
  AssetParseError,
  createReader,
  type Reader
} from '@botzin/asset-headers/reader';

import { type Mesh, readMesh } from './mesh.ts';
import { buildOldStreams, packOldStreams } from './old-shape.ts';
import { readSequenceRecord } from './sequence-record.ts';
import { createStreams } from './streams.ts';

/** Stock TGE 1.4 `TSShape::smVersion`, the newest version read. */
const STOCK_VERSION = 24;

/** First version using the memory-buffer layout; older shapes go through the old reader. */
const BUFFER_LAYOUT_VERSION = 19;

/** Versions below this keep skins in a separate list (stock `assembleShape`, `smReadVersion < 23`). */
const SEPARATE_SKINS_BELOW = 23;

/** The oldest version whose sequence records and mesh lists this converter reads. */
const OLDEST_VERSION = 17;

const EXPORTER_SHIFT = 16;
const VERSION_MASK = 0xff;
const WORD_BYTES = 4;

/** `Quat16` full scale (stock `Quat16::MAX_VAL`). */
const QUAT16_MAX = 0x7fff;

/** Converts a stored `Quat16` to the unit quaternion `[x, y, z, w]` a glTF node wants. */
export const decodeQuat16 = (shorts: Int16Array, index: number) => {
  const x = (shorts[index * 4] ?? 0) / QUAT16_MAX;
  const y = (shorts[index * 4 + 1] ?? 0) / QUAT16_MAX;
  const z = (shorts[index * 4 + 2] ?? 0) / QUAT16_MAX;
  const w = (shorts[index * 4 + 3] ?? 0) / QUAT16_MAX;
  const length = Math.hypot(x, y, z, w) || 1;

  // Torque quaternions are stored for row-vector matrices, so the glTF rotation is the conjugate. The skin
  // bind-pose check in `shape.test.ts` fails if this is wrong.
  return [-x / length, -y / length, -z / length, w / length] as const;
};

/** Reads the `TSMaterialList` after the sequence table (stock `TSMaterialList::read`). */
const readMaterialList = (reader: Reader, version: number) => {
  reader.u8(); // list version
  const count = reader.u32();
  const names: string[] = [];

  if (count > reader.remaining()) {
    reader.fail(
      'bad-structure',
      `material count ${String(count)} is too large`
    );

    return { flags: new Uint32Array(0), names };
  }

  for (let index = 0; index < count && !reader.failed(); index++) {
    names.push(reader.nameU8());
  }

  const flags = new Uint32Array(count);

  for (let index = 0; index < count && !reader.failed(); index++) {
    flags[index] = reader.u32();
  }

  // reflectance, bump and detail maps (v>=5), detail scales (v>11), reflection amounts (v>20): not converted
  const arrays =
    (version >= 5 ? 3 : 0) + (version > 11 ? 1 : 0) + (version > 20 ? 1 : 0);

  reader.skipArray(count, WORD_BYTES * arrays, 'TSMaterialList arrays');

  return { flags, names };
};

/** Reads `count` NUL-terminated names from the byte stream. */
const readNames = (
  streams: ReturnType<typeof createStreams>,
  count: number
) => {
  const names: string[] = [];

  for (let index = 0; index < count && !streams.status(); index++) {
    let text = '';
    let code = streams.u8();

    while (code !== 0 && !streams.status()) {
      text += String.fromCharCode(code);
      code = streams.u8();
    }

    names.push(text);
  }

  return names;
};

/** Reinterprets integer words as floats, for the records that mix `S32` and `F32` fields. */
const asFloats = (words: Int32Array) =>
  new Float32Array(words.buffer, words.byteOffset, words.length);

/** Walks the memory buffer in stock `TSShape::assembleShape` order and returns the shape's tables. */
const assembleShape = (
  streams: ReturnType<typeof createStreams>,
  version: number
) => {
  const nodeCount = streams.i32();
  const objectCount = streams.i32();
  const decalCount = streams.i32();
  const subShapeCount = streams.i32();
  const iflCount = streams.i32();
  let rotationCount = 0;
  let translationCount = 0;
  let uniformScaleCount = 0;
  let alignedScaleCount = 0;
  let arbitraryScaleCount = 0;

  if (version < 22) {
    rotationCount = translationCount = streams.i32() - nodeCount;
  } else {
    rotationCount = streams.i32();
    translationCount = streams.i32();
    uniformScaleCount = streams.i32();
    alignedScaleCount = streams.i32();
    arbitraryScaleCount = streams.i32();
  }

  const groundFrameCount = version > 23 ? streams.i32() : 0;
  const objectStateCount = streams.i32();
  const decalStateCount = streams.i32();
  const triggerCount = streams.i32();
  const detailCount = streams.i32();
  const meshCount = streams.i32();
  const skinCount = version < SEPARATE_SKINS_BELOW ? streams.i32() : 0;
  const nameCount = streams.i32();

  streams.i32(); // smallestVisibleSize
  streams.i32(); // smallestVisibleDL
  streams.guard();
  streams.floats(2 + 3 + 6); // radius, tubeRadius, center, bounds
  streams.guard();

  const nodeWords = streams.ints(nodeCount * 5);

  streams.guard();

  const objectWords = streams.ints(objectCount * 6);

  streams.guard();
  streams.ints(decalCount * 5);
  streams.guard();
  const iflWords = streams.ints(iflCount * 5);
  streams.guard();

  const subShapeFirstNode = streams.ints(subShapeCount);
  const subShapeFirstObject = streams.ints(subShapeCount);

  streams.ints(subShapeCount); // first decal
  streams.guard();

  const subShapeNumNodes = streams.ints(subShapeCount);
  const subShapeNumObjects = streams.ints(subShapeCount);

  streams.ints(subShapeCount); // num decals
  streams.guard();

  const defaultRotations = streams.shorts(nodeCount * 4);
  const defaultTranslations = streams.floats(nodeCount * 3);
  const nodeTranslations = streams.floats(translationCount * 3);
  const nodeRotations = streams.shorts(rotationCount * 4);

  streams.guard();

  const uniformScales = streams.floats(version > 21 ? uniformScaleCount : 0);
  const alignedScales = streams.floats(
    version > 21 ? alignedScaleCount * 3 : 0
  );
  const arbitraryScaleFactors = streams.floats(
    version > 21 ? arbitraryScaleCount * 3 : 0
  );
  const arbitraryScaleRotations = streams.shorts(
    version > 21 ? arbitraryScaleCount * 4 : 0
  );

  if (version > 21) {
    streams.guard();
  }

  const groundTranslations = streams.floats(groundFrameCount * 3);
  const groundRotations = streams.shorts(groundFrameCount * 4);

  if (version > 23) {
    streams.guard();
  }

  const objectStateWords = streams.ints(objectStateCount * 3);

  streams.guard();
  streams.ints(decalStateCount);
  streams.guard();

  const triggerWords = streams.ints(triggerCount * 2);

  streams.guard();

  const detailWords = streams.ints(detailCount * 7);

  streams.guard();

  const meshes: (Mesh | null)[] = [];

  for (let index = 0; index < meshCount && !streams.status(); index++) {
    const mesh = readMesh(streams, version, meshes);

    if (mesh instanceof AssetParseError) {
      return mesh;
    }

    meshes.push(mesh);
  }

  streams.guard();

  const names = readNames(streams, nameCount);

  streams.guard();

  return {
    alignedScales,
    arbitraryScaleFactors,
    arbitraryScaleRotations,
    defaultRotations,
    defaultTranslations,
    detailWords,
    groundRotations,
    groundTranslations,
    iflWords,
    meshes,
    names,
    nodeCount,
    nodeRotations,
    nodeTranslations,
    nodeWords,
    objectStateWords,
    objectWords,
    skinCount,
    subShapeFirstNode,
    subShapeFirstObject,
    subShapeNumNodes,
    subShapeNumObjects,
    triggerWords,
    uniformScales
  };
};

/** Parses a whole DTS file (stock `TSShape::read`) into tables a glTF writer can use. */
export const parseShape = (bytes: Uint8Array) => {
  const reader = createReader(bytes);
  const word = reader.u32();
  const version = word & VERSION_MASK;
  const exporterVersion = word >>> EXPORTER_SHIFT;

  const headerFailure = reader.status();

  if (headerFailure) {
    return headerFailure;
  }

  if (version > STOCK_VERSION || version < OLDEST_VERSION) {
    return new AssetParseError(
      'unsupported-version',
      `DTS version ${String(version)} is outside ${String(OLDEST_VERSION)}..${String(STOCK_VERSION)}`,
      0
    );
  }

  const modern = version >= BUFFER_LAYOUT_VERSION;
  const buffer = modern
    ? (() => {
        const sizeMemBuffer = reader.u32();
        const start16 = reader.u32();
        const start8 = reader.u32();
        const start = reader.position();

        reader.skipArray(sizeMemBuffer, WORD_BYTES, 'memory buffer');

        return reader.status()
          ? undefined
          : {
              bytes: bytes.subarray(start, start + sizeMemBuffer * WORD_BYTES),
              start8,
              start16
            };
      })()
    : undefined;

  const sequenceTable = (() => {
    if (!modern) {
      return undefined;
    }

    const count = reader.i32();
    const records: {
      readonly nameIndex: number;
      readonly record: ReturnType<typeof readSequenceRecord>;
    }[] = [];

    for (let index = 0; index < count && !reader.failed(); index++) {
      const nameIndex = reader.i32();

      records.push({ nameIndex, record: readSequenceRecord(reader, version) });
    }

    return records;
  })();

  const old = modern ? undefined : buildOldStreams(reader, version);

  if (old instanceof AssetParseError) {
    return old;
  }

  // Old shapes store a "has material list" flag first; modern ones always carry the list.
  const materials =
    modern || old?.hasMaterials ? readMaterialList(reader, version) : undefined;

  const failure = reader.status();

  if (failure) {
    return failure;
  }

  const source = buffer ?? (old ? packOldStreams(old.layout) : undefined);

  if (!source) {
    return new AssetParseError('bad-structure', 'no memory buffer', 0);
  }

  const streams = createStreams(source.bytes, source.start16, source.start8);
  const tables = assembleShape(streams, version);

  if (tables instanceof AssetParseError) {
    return tables;
  }

  const streamFailure = streams.status();

  if (streamFailure) {
    return streamFailure;
  }

  const sequences = sequenceTable ?? old?.sequences ?? [];
  const materialList = materials ?? { flags: new Uint32Array(0), names: [] };

  if (modern && reader.remaining() > 0) {
    return new AssetParseError(
      'bad-structure',
      `${String(reader.remaining())} unread bytes after the material list`,
      reader.position()
    );
  }

  const {
    detailWords,
    nodeWords,
    objectStateWords,
    objectWords,
    triggerWords
  } = tables;
  const detailSizes = asFloats(detailWords);
  const objectStates = asFloats(objectStateWords);

  return {
    exporterVersion,
    materials: materialList,
    ok: true as const,
    sequences: sequences.map(({ nameIndex, record }) => ({
      ...record,
      name: tables.names[nameIndex] ?? ''
    })),
    tables: {
      ...tables,
      details: Array.from({ length: detailWords.length / 7 }, (_, index) => ({
        name: tables.names[detailWords[index * 7] ?? -1] ?? '',
        objectDetailNum: detailWords[index * 7 + 2] ?? 0,
        size: detailSizes[index * 7 + 3] ?? 0,
        subShapeNum: detailWords[index * 7 + 1] ?? 0
      })),
      iflMaterials: Array.from(
        { length: tables.iflWords.length / 5 },
        (_, index) => ({
          name: tables.names[tables.iflWords[index * 5] ?? -1] ?? '',
          slot: tables.iflWords[index * 5 + 1] ?? -1
        })
      ),
      nodes: Array.from({ length: tables.nodeCount }, (_, index) => ({
        name: tables.names[nodeWords[index * 5] ?? -1] ?? '',
        parent: nodeWords[index * 5 + 1] ?? -1
      })),
      objects: Array.from({ length: objectWords.length / 6 }, (_, index) => ({
        name: tables.names[objectWords[index * 6] ?? -1] ?? '',
        nodeIndex: objectWords[index * 6 + 3] ?? -1,
        numMeshes: objectWords[index * 6 + 1] ?? 0,
        startMeshIndex: objectWords[index * 6 + 2] ?? 0
      })),
      objectStates: Array.from(
        { length: objectStateWords.length / 3 },
        (_, index) => ({
          frameIndex: objectStateWords[index * 3 + 1] ?? 0,
          matFrameIndex: objectStateWords[index * 3 + 2] ?? 0,
          vis: objectStates[index * 3] ?? 1
        })
      ),
      triggers: Array.from({ length: triggerWords.length / 2 }, (_, index) => ({
        pos: asFloats(triggerWords)[index * 2 + 1] ?? 0,
        state: triggerWords[index * 2] ?? 0
      }))
    },
    version
  };
};

/** A parsed DTS shape. */
export type Shape = Exclude<ReturnType<typeof parseShape>, AssetParseError>;
