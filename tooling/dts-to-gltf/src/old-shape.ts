import { AssetParseError, type Reader } from '@botzin/asset-headers/reader';

import { MESH_TYPES } from './mesh.ts';
import { readSequenceRecord } from './sequence-record.ts';

const WORD_BYTES = 4;

/** Slots of the 15 leading count words (stock `readOldShape` comment block). */
const SLOT = {
  decals: 2,
  decalStates: 7,
  details: 9,
  ifl: 4,
  meshes: 10,
  names: 12,
  nodes: 0,
  nodeStates: 5,
  objects: 1,
  objectStates: 6,
  skins: 11,
  smallestDetail: 14,
  smallestSize: 13,
  subShapes: 3,
  triggers: 8
} as const;

const COUNT_SLOTS = 15;

/** Stock fills the derived detail fields with these when reading an old shape. */
const UNKNOWN_ERROR = -1;

/** Reads a counted record that fits in the file, failing the reader when the count is absurd. */
const checkedCount = (reader: Reader, count: number, wordsEach: number) => {
  if (count < 0 || count * wordsEach * WORD_BYTES > reader.remaining()) {
    reader.fail(
      'bad-structure',
      `old shape count ${String(count)} does not fit`
    );

    return 0;
  }

  return count;
};

/**
 * Reads a pre-v19 shape (stock `TSShape::readOldShape`, `tsShapeOldRead.cc`) and rewrites it into the memory-buffer
 * layout of v19+, so the normal assembler can read it. Only versions 17 and 18, plain meshes and no separate skins
 * are supported; the only old file in the corpus is a v18 marker with one mesh.
 */
export const buildOldStreams = (reader: Reader, version: number) => {
  const words: number[] = new Array<number>(COUNT_SLOTS).fill(0);
  const shorts: number[] = [];
  const bytes: number[] = [];
  let guardValue = 0;

  /** Appends one guard value to all three streams, as stock `oldAllocGuard` does. */
  const guard = () => {
    words.push(guardValue);
    shorts.push(guardValue & 0xffff);
    bytes.push(guardValue & 0xff);
    guardValue++;
  };

  /** Copies `count` words from the file to the 32-bit stream. */
  const copy32 = (count: number) => {
    for (let index = 0; index < count && !reader.failed(); index++) {
      words.push(reader.i32());
    }
  };

  /** Copies `count` 16-bit values from the file to the 16-bit stream. */
  const copy16 = (count: number) => {
    for (let index = 0; index < count && !reader.failed(); index++) {
      shorts.push(reader.u16());
    }
  };

  /** Reads a count into one of the 15 leading slots instead of the stream. */
  const slot = (index: number) => {
    const count = checkedCount(reader, reader.i32(), 1);

    words[index] = count;

    return count;
  };

  /** Appends `count` copies of `value`. */
  const pad32 = (count: number, value = 0) => {
    for (let index = 0; index < count; index++) {
      words.push(value);
    }
  };

  /**
   *
   */
  /** Builds the error for an old-shape feature this converter does not read. */
  const failUnsupported = (what: string) =>
    new AssetParseError(
      'unsupported-version',
      `old shape (v${String(version)}): ${what} is not converted`,
      reader.position()
    );

  guard();
  copy32(1 + 1 + 3 + 6); // radius, tubeRadius, center, bounds
  guard();

  const nodeCount = slot(SLOT.nodes);

  for (let index = 0; index < nodeCount; index++) {
    copy32(2);
    pad32(3);
  }

  guard();

  const objectCount = slot(SLOT.objects);

  for (let index = 0; index < objectCount; index++) {
    copy32(4);
    pad32(2);
  }

  guard();

  const decalCount = slot(SLOT.decals);

  for (let index = 0; index < decalCount; index++) {
    copy32(4);
    pad32(1);
  }

  guard();

  const iflCount = slot(SLOT.ifl);

  for (let index = 0; index < iflCount; index++) {
    copy32(2);
    pad32(3);
  }

  guard();

  const subShapeCount = slot(SLOT.subShapes);
  const firsts: number[][] = [];

  for (let table = 0; table < 3; table++) {
    const first: number[] = [];

    for (let index = 0; index < subShapeCount && !reader.failed(); index++) {
      first.push(reader.i32());
    }

    // Old shapes store one extra word after the first two tables (the end index), which stock discards.
    if (table < 2) {
      reader.i32();
    }

    firsts.push(first);
    words.push(...first);
  }

  guard();

  // Per-subshape counts are derived from the next subshape's first index, as stock does.
  const totals = [nodeCount, objectCount, decalCount];

  for (let table = 0; table < 3; table++) {
    const first = firsts[table] ?? [];
    const counts: number[] = [];
    let previous = totals[table] ?? 0;

    for (let index = subShapeCount - 1; index >= 0; index--) {
      const start = first[index] ?? 0;

      counts[index] = previous - start;
      previous = start;
    }

    words.push(...counts);
  }

  guard();

  const nodeStates = slot(SLOT.nodeStates);

  for (let index = 0; index < nodeStates && !reader.failed(); index++) {
    copy16(4);
    copy32(3);
  }

  guard();

  const objectStates = slot(SLOT.objectStates);

  copy32(objectStates * 3);
  guard();

  const decalStates = slot(SLOT.decalStates);

  copy32(decalStates);
  guard();

  const triggers = slot(SLOT.triggers);

  copy32(triggers * 2);
  guard();

  const detailCount = slot(SLOT.details);

  for (let index = 0; index < detailCount && !reader.failed(); index++) {
    copy32(3);

    const sizeBits = reader.i32();
    const size = new Float32Array(new Int32Array([sizeBits]).buffer)[0] ?? 0;

    words.push(sizeBits);
    // averageError and maxError, then polyCount, which stock sets for old shapes
    pad32(2, new Int32Array(new Float32Array([UNKNOWN_ERROR]).buffer)[0] ?? 0);
    pad32(1);

    if (size >= 0) {
      words[SLOT.smallestSize] = Math.trunc(size);
      words[SLOT.smallestDetail] = index;
    }
  }

  guard();

  const sequenceCount = checkedCount(reader, reader.i32(), 1);
  const sequences: {
    nameIndex: number;
    record: ReturnType<typeof readSequenceRecord>;
  }[] = [];

  for (let index = 0; index < sequenceCount && !reader.failed(); index++) {
    const nameIndex = reader.i32();

    sequences.push({ nameIndex, record: readSequenceRecord(reader, version) });
  }

  const meshCount = slot(SLOT.meshes);

  for (let index = 0; index < meshCount && !reader.failed(); index++) {
    const type = reader.i32();

    words.push(type);

    if (type === MESH_TYPES.null) {
      continue;
    }

    if (type !== MESH_TYPES.standard) {
      return failUnsupported(`mesh type ${String(type)}`);
    }

    guard();
    copy32(2); // numFrames, numMatFrames
    pad32(1, -1); // parentMesh
    pad32(10); // bounds, center and radius are recomputed by stock

    const vertexCount = checkedCount(reader, reader.i32(), 3);

    words.push(vertexCount);
    copy32(vertexCount * 3);

    const texCoordCount = checkedCount(reader, reader.i32(), 2);

    words.push(texCoordCount);
    copy32(texCoordCount * 2);

    const normalCount = checkedCount(reader, reader.i32(), 3);

    copy32(normalCount * 3);

    const primitiveCount = checkedCount(reader, reader.i32(), 2);

    words.push(primitiveCount);

    for (
      let primitive = 0;
      primitive < primitiveCount && !reader.failed();
      primitive++
    ) {
      if (version < 18) {
        shorts.push(reader.i32() & 0xffff, reader.i32() & 0xffff);
      } else {
        copy16(2);
      }

      copy32(1);
    }

    const indexCount = checkedCount(reader, reader.i32(), 1);

    words.push(indexCount);

    if (version < 18) {
      for (let item = 0; item < indexCount && !reader.failed(); item++) {
        shorts.push(reader.i32() & 0xffff);
      }
    } else {
      copy16(indexCount);
    }

    pad32(1); // mergeIndices: none
    copy32(2); // vertsPerFrame, flags
    guard();
  }

  guard();

  const nameCount = slot(SLOT.names);

  for (let index = 0; index < nameCount && !reader.failed(); index++) {
    const length = checkedCount(reader, reader.i32(), 0);

    for (
      let character = 0;
      character < length && !reader.failed();
      character++
    ) {
      bytes.push(reader.u8());
    }

    bytes.push(0);
  }

  guard();

  const hasMaterials = reader.i32();

  words[SLOT.skins] = 0;

  const failure = reader.status();

  if (failure) {
    return failure;
  }

  return {
    hasMaterials: hasMaterials !== 0,
    layout: { bytes, shorts, words },
    sequences
  };
};

/** Packs the three rewritten streams into one memory buffer: 32-bit words, then 16-bit words, then bytes. */
export const packOldStreams = (layout: {
  readonly bytes: readonly number[];
  readonly shorts: readonly number[];
  readonly words: readonly number[];
}) => {
  const shortWords = Math.ceil(layout.shorts.length / 2);
  const byteWords = Math.ceil(layout.bytes.length / WORD_BYTES);
  const total = layout.words.length + shortWords + byteWords;
  const buffer = new Uint8Array(total * WORD_BYTES);
  const view = new DataView(buffer.buffer);

  layout.words.forEach((value, index) => {
    view.setInt32(index * WORD_BYTES, value, true);
  });

  const shortStart = layout.words.length * WORD_BYTES;

  layout.shorts.forEach((value, index) => {
    view.setUint16(shortStart + index * 2, value & 0xffff, true);
  });

  const byteStart = (layout.words.length + shortWords) * WORD_BYTES;

  layout.bytes.forEach((value, index) => {
    view.setUint8(byteStart + index, value);
  });

  return {
    bytes: buffer,
    start8: layout.words.length + shortWords,
    start16: layout.words.length
  };
};
