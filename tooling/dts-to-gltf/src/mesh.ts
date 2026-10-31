import { AssetParseError } from '@botzin/asset-headers/reader';

import { type createStreams } from './streams.ts';

type Streams = ReturnType<typeof createStreams>;

/** `TSMesh` type ids stored in front of every mesh (stock `ts/tsMesh.h`). */
export const MESH_TYPES = {
  decal: 2,
  null: 4,
  skin: 1,
  sorted: 3,
  standard: 0
} as const;

/** `TSDrawPrimitive` bits in `matIndex` (stock `ts/tsMesh.h`). */
const PRIMITIVE_TYPE_MASK = 3 << 30;
const PRIMITIVE_INDEXED = 1 << 29;
const PRIMITIVE_NO_MATERIAL = 1 << 28;
const PRIMITIVE_MATERIAL_MASK = ~(
  PRIMITIVE_TYPE_MASK |
  PRIMITIVE_INDEXED |
  PRIMITIVE_NO_MATERIAL
);

/** First version that stores one byte per encoded normal next to the float normals. */
const ENCODED_NORMALS_VERSION = 22;

/** Floats per 4x4 bone transform. */
const MATRIX_FLOATS = 16;

/** Tables that follow a sorted mesh's clusters: startCluster, firstVerts, numVerts, firstTVerts. */
const SORTED_TABLES = 4;

/** Ints per sorted-mesh cluster. */
const CLUSTER_INTS = 8;

type Skin = {
  readonly boneIndex: Int32Array;
  readonly initialNormals: Float32Array;
  readonly initialTransforms: Float32Array;
  readonly initialVertices: Float32Array;
  readonly nodeIndex: Int32Array;
  readonly vertexIndex: Int32Array;
  readonly weight: Float32Array;
};

/**
 * Reads the skin data of a `TSSkinMesh` (stock `TSSkinMesh::assemble`). Counts are always stored; the arrays are
 * stored only when the mesh has no parent, otherwise the child shares its parent's.
 */
const readSkin = (
  streams: Streams,
  version: number,
  parent: Skin | undefined
): Skin => {
  const initialVertexCount = streams.i32();
  const initialVertices =
    parent?.initialVertices ?? streams.floats(initialVertexCount * 3);
  const initialNormals =
    parent?.initialNormals ?? streams.floats(initialVertexCount * 3);

  if (!parent && version >= ENCODED_NORMALS_VERSION) {
    streams.bytes(initialVertexCount);
  }

  const boneCount = streams.i32();
  const initialTransforms =
    parent?.initialTransforms ?? streams.floats(boneCount * MATRIX_FLOATS);
  const influenceCount = streams.i32();
  const vertexIndex = parent?.vertexIndex ?? streams.ints(influenceCount);
  const boneIndex = parent?.boneIndex ?? streams.ints(influenceCount);
  const weight = parent?.weight ?? streams.floats(influenceCount);
  const nodeCount = streams.i32();
  const nodeIndex = parent?.nodeIndex ?? streams.ints(nodeCount);

  streams.guard();

  return {
    boneIndex,
    initialNormals,
    initialTransforms,
    initialVertices,
    nodeIndex,
    vertexIndex,
    weight
  };
};

/** Skips the `TSSortedMesh` tables; the depth-sort clusters only matter to the old renderer. */
const skipSortedTail = (streams: Streams) => {
  streams.ints(streams.i32() * CLUSTER_INTS);

  for (let table = 0; table < SORTED_TABLES; table++) {
    streams.ints(streams.i32());
  }

  streams.i32(); // alwaysWriteDepth
  streams.guard();
};

/** A mesh as read from the buffer, with parent-shared arrays already resolved. */
export type Mesh = {
  readonly bounds: Float32Array;
  readonly indices: Int16Array;
  readonly normals: Float32Array;
  readonly numFrames: number;
  readonly parentMesh: number;
  readonly primitiveMaterials: Int32Array;
  readonly primitiveWords: Int16Array;
  readonly skin: Skin | undefined;
  readonly texCoords: Float32Array;
  readonly type: number;
  readonly vertexCount: number;
  readonly vertices: Float32Array;
  readonly vertsPerFrame: number;
};

/**
 * Reads one entry of a shape's mesh list (stock `TSShape::assembleShape` mesh loop and `TSMesh::assemble`).
 * `previous` holds the meshes already read, which a child mesh points at through `parentMesh` to share their
 * vertex, tex-coord and normal arrays. A null mesh is `null`.
 */
export const readMesh = (
  streams: Streams,
  version: number,
  previous: readonly (Mesh | null)[]
) => {
  const type = streams.i32();

  if (type === MESH_TYPES.null) {
    return null;
  }

  if (
    type !== MESH_TYPES.standard &&
    type !== MESH_TYPES.skin &&
    type !== MESH_TYPES.sorted
  ) {
    return new AssetParseError(
      'unsupported-version',
      `mesh type ${String(type)} (decal meshes are not converted)`,
      0
    );
  }

  streams.guard();

  const numFrames = streams.i32();
  streams.i32(); // numMatFrames
  const parentMesh = streams.i32();
  const bounds = streams.floats(6);

  streams.floats(3); // center
  streams.i32(); // radius, stored as an integer

  const vertexCount = streams.i32();
  const parent = parentMesh >= 0 ? previous[parentMesh] : undefined;

  if (parentMesh >= 0 && !parent) {
    return new AssetParseError(
      'bad-structure',
      `mesh parent ${String(parentMesh)} is not an earlier mesh`,
      0
    );
  }

  // A child mesh stores only its counts; its arrays are the parent's (stock `getSharedData32`).
  const vertices = parent?.vertices ?? streams.floats(vertexCount * 3);
  const texCoordCount = streams.i32();
  const texCoords = parent?.texCoords ?? streams.floats(texCoordCount * 2);
  const normals = parent?.normals ?? streams.floats(vertexCount * 3);

  if (!parent && version >= ENCODED_NORMALS_VERSION) {
    streams.bytes(vertexCount); // encoded normals; the float normals above are the exact source
  }

  const primitiveCount = streams.i32();
  const primitiveWords = streams.shorts(primitiveCount * 2);
  const primitiveMaterials = streams.ints(primitiveCount);
  const indices = streams.shorts(streams.i32());

  streams.shorts(streams.i32()); // mergeIndices

  const vertsPerFrame = streams.i32();

  streams.i32(); // flags
  streams.guard();

  const skin =
    type === MESH_TYPES.skin
      ? readSkin(streams, version, parent?.skin)
      : undefined;

  if (type === MESH_TYPES.sorted) {
    skipSortedTail(streams);
  }

  return {
    bounds,
    indices,
    normals,
    numFrames,
    parentMesh,
    primitiveMaterials,
    primitiveWords,
    skin,
    texCoords,
    type,
    vertexCount,
    vertices,
    vertsPerFrame
  } satisfies Mesh;
};

/** Marks triangles whose primitive had no material (a missing texture in the exporter). */
export const NO_MATERIAL = -1;

/**
 * Converts a mesh's primitives to triangle lists grouped by material index. Strips and fans are both unwound as
 * strips with alternating vertex order, as stock `TSMesh::convertToTris` does, and degenerate triangles are dropped.
 */
export const triangulate = (mesh: Mesh) => {
  const groups = new Map<number, number[]>();

  for (
    let primitive = 0;
    primitive < mesh.primitiveMaterials.length;
    primitive++
  ) {
    const matIndex = mesh.primitiveMaterials[primitive] ?? 0;
    const start = (mesh.primitiveWords[primitive * 2] ?? 0) & 0xffff;
    const count = (mesh.primitiveWords[primitive * 2 + 1] ?? 0) & 0xffff;
    const material =
      matIndex & PRIMITIVE_NO_MATERIAL
        ? NO_MATERIAL
        : matIndex & PRIMITIVE_MATERIAL_MASK;
    const triangles = groups.get(material) ?? [];
    /** Reads one index of the current primitive as unsigned 16-bit. */
    const at = (offset: number) => (mesh.indices[start + offset] ?? 0) & 0xffff;

    if ((matIndex & PRIMITIVE_TYPE_MASK) === 0) {
      for (let offset = 0; offset + 2 < count; offset += 3) {
        triangles.push(at(offset), at(offset + 1), at(offset + 2));
      }
    } else {
      let first = at(0);
      let second = 0;
      let third = at(1);
      let nextIsSecond = true;

      for (let offset = 2; offset < count; offset++) {
        if (nextIsSecond) {
          second = third;
        } else {
          first = third;
        }

        nextIsSecond = !nextIsSecond;
        third = at(offset);

        if (first !== second && second !== third && third !== first) {
          triangles.push(first, second, third);
        }
      }
    }

    groups.set(material, triangles);
  }

  return groups;
};
