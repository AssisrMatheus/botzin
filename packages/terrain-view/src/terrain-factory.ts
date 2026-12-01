// Renderer-free terrain mesh (T-059): the mesh and material of one Torque terrain block, built from the arrays the
// Rust loader returned. It owns no renderer, scene or camera, so an application that already has them (the game
// shell) adds the mesh to its own scene; `createTerrainView` is the stand-alone viewer built on the same parts.
import type { TerrainData, TerrainLod } from '@botzin/terrain/terrain-wasm';

import { HEIGHT_SCALE } from '@botzin/terrain/terrain-wasm';
import {
  BufferAttribute,
  BufferGeometry,
  Mesh,
  Sphere,
  type Texture,
  TextureLoader,
  Vector3
} from 'three/webgpu';

import { createTerrainMaterial } from './terrain-material.ts';
import { buildTerrainGeometry } from './terrain-mesh.ts';

/**
 * `pref::Terrain::screenError`, the pixel error the original's chunk level of detail allows (`bin:0x61f800` registers it,
 * default `bin:0x722820`; the prefs of the reference install keep 4).
 */
export const SCREEN_ERROR = 4;

/** Drives the chunk level of detail of a terrain mesh (T-112). */
export type TerrainLodDriver = {
  /** Releases the Rust state. */
  dispose: () => void;
  /**
   * Rebuilds the mesh's triangles for the camera, if it or the projection moved since the last call. `worldToScreen` is
   * `dglProjectRadius(1, 1)`: the viewport height over `2 tan(fov / 2)`. Allocates nothing.
   */
  update: (camera: Vector3, worldToScreen: number) => void;
};

/** The terrain's mesh and the world height of its highest point. */
export type TerrainMesh = {
  /** Releases the geometry, level-of-detail state and original material, even after a material swap. */
  dispose: () => void;
  /**
   * The drawn ground's height at a Torque world `(x, y)` on the triangles the level of detail drew last (T-534): what a
   * ray down onto the mesh would hit, without a ray cast. `NaN` outside the block or without a level of detail (the
   * full-resolution mesh is the collision terrain itself). Read-only; allocates nothing.
   */
  drawnHeight: (x: number, y: number) => number;
  /**
   * `drawnHeight` for `count` points at once (T-535): Torque world `x y` pairs in `xy`, each height (or `NaN`) into `out`.
   * The frame path's form: no number crosses a call, so V8's mid tier boxes none.
   */
  drawnHeights: (xy: Float64Array, out: Float64Array, count: number) => void;
  /** World height of the highest sample, for placing things above the terrain. */
  heightMax: number;
  /** The level-of-detail driver; absent when the data has no WebAssembly level-of-detail state. */
  lod?: TerrainLodDriver;
  /** The block, positioned in three.js space (Torque `(x, y, z)` is `(x, z, -y)`). */
  mesh: Mesh;
};

/** What the factory needs: the parsed terrain and where its material textures live. */
export type TerrainMeshOptions = {
  /** Terrain data from the WebAssembly loader. */
  data: TerrainData;
  /** Loads one texture; defaults to three.js's `TextureLoader`. Tests and loaders with a cache pass their own. */
  loadTexture?: (url: string) => Promise<Texture>;
  /** `TerrainBlock.position` in Torque space, x and y only (`maps.<id>.terrain.position` in the content). */
  position?: readonly [number, number];
  /** Grid spacing in world units (`maps.<id>.terrain.squareSize` in the content). */
  squareSize?: number;
  /** Maps a material path (`base/data/terrains/stone`) to a texture URL. */
  textureUrl: (material: string) => string;
};

/** The full-resolution mesh: every square, no level of detail. */
const fullGeometry = (heights: Uint16Array, squareSize: number) => {
  const { indices, positions, uvs } = buildTerrainGeometry(heights, squareSize);
  const geometry = new BufferGeometry();

  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.computeVertexNormals();

  return geometry;
};

/** A mesh whose buffers are sized for the largest level-of-detail update; {@link lodDriver} fills them. */
const lodGeometry = (
  lod: TerrainLod,
  squareSize: number,
  heightMax: number
) => {
  const geometry = new BufferGeometry();
  const { indices, vertices } = lod.capacity;
  const attributes = [
    ['position', new BufferAttribute(new Float32Array(vertices * 3), 3)],
    ['uv', new BufferAttribute(new Float32Array(vertices * 2), 2)],
    ['normal', new BufferAttribute(new Float32Array(vertices * 3), 3)]
  ] as const;

  // Uploaded when `needsUpdate` bumps its version, not every render: three.js re-uploads a `DynamicDrawUsage`
  // attribute on every render (`renderers/common/Attributes.js:162`), its only effect on WebGPU (T-374).
  for (const [name, attribute] of attributes) {
    geometry.setAttribute(name, attribute);
  }

  const index = new BufferAttribute(new Uint32Array(indices), 1);

  geometry.setIndex(index);
  geometry.setDrawRange(0, 0);
  geometry.boundingSphere = blockSphere(squareSize, heightMax);

  return geometry;
};

/** Where the block's corner sits, which is not a free parameter of the block's size. */
const BLOCK_SIDE = 256;

/** Leaves an attribute's update ranges as they are. */
const keepRanges = () => undefined;

/**
 * Gives an attribute one update range that stays: three's WebGPU upload calls `clearUpdateRanges` after every upload
 * (`WebGPUAttributeUtils.js:272`), which empties the array, and the next `addUpdateRange` then makes a new range object and
 * a new backing store each time the camera moves. Here the range is made once, and the attribute's own
 * `clearUpdateRanges` leaves it in place (T-330); {@link markUpdated} rewrites its count.
 */
const keepOneRange = (attribute: BufferAttribute) => {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, 0);
  attribute.clearUpdateRanges = keepRanges;
};

/** Marks the first `count` values of an attribute as the only range to upload, without allocating. */
const markUpdated = (attribute: BufferAttribute, count: number) => {
  const only = attribute.updateRanges[0];

  if (only !== undefined) {
    only.start = 0;
    only.count = count;
  }

  attribute.needsUpdate = true;
};

/** Rebuilds `mesh`'s triangles from the Rust level of detail when the camera or the projection changes. */
const lodDriver = (
  lod: TerrainLod,
  mesh: Mesh,
  origin: readonly [number, number]
): TerrainLodDriver => {
  const { geometry } = mesh;
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  const normal = geometry.getAttribute('normal');
  const { index } = geometry;
  // The last camera and projection: fields of one object, not captured `let`s (a double stored into a closure variable is a
  // new heap number per write) (T-340).
  const last = { key: Number.NaN, x: Number.NaN, y: Number.NaN, z: Number.NaN };
  /** The inputs of one level-of-detail update, refilled in place. */
  const args = {
    screenError: SCREEN_ERROR,
    worldToScreen: 0,
    x: 0,
    y: 0,
    z: 0
  };

  if (
    !(position instanceof BufferAttribute) ||
    !(uv instanceof BufferAttribute) ||
    !(normal instanceof BufferAttribute) ||
    index === null
  ) {
    throw new Error('the level-of-detail geometry lost an attribute');
  }

  keepOneRange(position);
  keepOneRange(uv);
  keepOneRange(normal);
  keepOneRange(index);

  const positions = position.array as Float32Array;
  const uvs = uv.array as Float32Array;
  const normals = normal.array as Float32Array;
  const indices = index.array as Uint32Array;

  /** Releases the Rust state. */
  const dispose = () => {
    lod.dispose();
  };
  /** Rebuilds the triangles for the camera when it or the projection moved. */
  const update = (camera: Vector3, worldToScreen: number) => {
    // The block's own Torque space: x east, y north (scene -z), z up (scene y), relative to the block's corner.
    args.x = camera.x - origin[0];
    args.y = -camera.z - origin[1];
    args.z = camera.y;
    args.worldToScreen = worldToScreen;

    if (
      args.x === last.x &&
      args.y === last.y &&
      args.z === last.z &&
      worldToScreen === last.key
    ) {
      return;
    }

    last.x = args.x;
    last.y = args.y;
    last.z = args.z;
    last.key = worldToScreen;

    const frame = lod.updateBlock(args);

    lod.copyTo(positions, uvs, normals, indices);

    markUpdated(position, frame.vertexCount * 3);
    markUpdated(uv, frame.vertexCount * 2);
    markUpdated(normal, frame.vertexCount * 3);
    markUpdated(index, frame.indexCount);
    geometry.setDrawRange(0, frame.indexCount);
  };

  return { dispose, update };
};

/** Chunks per side of a block (`TerrainBlock::ChunkWidth`, `packages/terrain/src/lod.rs` `CHUNKS`). */
const CHUNKS = 64;
/** Squares per side of a chunk (`lod.rs` `CHUNK_SQUARES`). */
const CHUNK_SQUARES = 4;

/**
 * The drawn height under points of a level-of-detail mesh. `lod.rs` `TerrainLod::update` emits every chunk in row-major
 * order (`cy` outer, `cx` inner) and each chunk's triangles inside its own square, so the triangles' chunk keys
 * (`cy * 64 + cx`, from each centroid) never decrease along the index buffer: a binary search finds the point's chunk and
 * at most its 32 triangles are tested (`MAX_CHUNK_INDICES` 96). Mesh space: x east, y up, z south, from the block corner.
 *
 * T-535: one call writes every point's height into `out` (Torque world `x y` pairs in `xy`, `NaN` outside the block), with
 * the chunk key computed inline and no number passed to or returned from another function: a call per point boxed its two
 * arguments and its result in V8's mid tier (Maglev), about 0.5 KB per drawn frame for a bot's 21 ground samples.
 */
const drawnHeightsOf = (mesh: Mesh, squareSize: number) => {
  const chunkSide = squareSize * CHUNK_SQUARES;

  return (xy: Float64Array, out: Float64Array, count: number) => {
    const { geometry } = mesh;
    const { index } = geometry;
    const position = geometry.getAttribute('position');

    if (index === null || !(position instanceof BufferAttribute)) {
      out.fill(Number.NaN, 0, count);

      return;
    }

    const positions = position.array;
    const indices = index.array;
    const drawn =
      geometry.drawRange.count < indices.length
        ? geometry.drawRange.count
        : indices.length;
    const triangles = Math.floor(drawn / 3);

    for (let p = 0; p < count; p += 1) {
      // Torque world to the block's lattice space: x east, `north` y north, both from the block's corner.
      const lx = (xy[p * 2] ?? 0) - mesh.position.x;
      const north = (xy[p * 2 + 1] ?? 0) + mesh.position.z;
      const cx = Math.floor(lx / chunkSide);
      const cy = Math.floor(north / chunkSide);

      out[p] = Number.NaN;

      if (cx < 0 || cy < 0 || cx >= CHUNKS || cy >= CHUNKS) continue;

      const key = cy * CHUNKS + cx;
      let low = 0;
      let high = triangles;

      // The first triangle whose chunk key (from its centroid, as `lod.rs` keys it) is not under `key`.
      while (low < high) {
        const mid = (low + high) >>> 1;
        const a = (indices[mid * 3] ?? 0) * 3;
        const b = (indices[mid * 3 + 1] ?? 0) * 3;
        const c = (indices[mid * 3 + 2] ?? 0) * 3;
        const midKey =
          Math.floor(
            -(
              (positions[a + 2] ?? 0) +
              (positions[b + 2] ?? 0) +
              (positions[c + 2] ?? 0)
            ) /
              3 /
              chunkSide
          ) *
            CHUNKS +
          Math.floor(
            ((positions[a] ?? 0) + (positions[b] ?? 0) + (positions[c] ?? 0)) /
              3 /
              chunkSide
          );

        if (midKey < key) low = mid + 1;
        else high = mid;
      }

      // That chunk's triangles: the one the point is in gives its height.
      for (let t = low; t < triangles; t += 1) {
        const a = (indices[t * 3] ?? 0) * 3;
        const b = (indices[t * 3 + 1] ?? 0) * 3;
        const c = (indices[t * 3 + 2] ?? 0) * 3;
        const ax = positions[a] ?? 0;
        const ay = -(positions[a + 2] ?? 0);
        const bx = positions[b] ?? 0;
        const by = -(positions[b + 2] ?? 0);
        const qx = positions[c] ?? 0;
        const qy = -(positions[c + 2] ?? 0);
        const triangleKey =
          Math.floor(
            -(
              (positions[a + 2] ?? 0) +
              (positions[b + 2] ?? 0) +
              (positions[c + 2] ?? 0)
            ) /
              3 /
              chunkSide
          ) *
            CHUNKS +
          Math.floor((ax + bx + qx) / 3 / chunkSide);

        if (triangleKey !== key) break;

        const det = (by - qy) * (ax - qx) + (qx - bx) * (ay - qy);

        if (det === 0) continue;

        const u = ((by - qy) * (lx - qx) + (qx - bx) * (north - qy)) / det;
        const v = ((qy - ay) * (lx - qx) + (ax - qx) * (north - qy)) / det;
        const w = 1 - u - v;
        const edge = -1e-6;

        if (u >= edge && v >= edge && w >= edge) {
          out[p] =
            u * (positions[a + 1] ?? 0) +
            v * (positions[b + 1] ?? 0) +
            w * (positions[c + 1] ?? 0);
          break;
        }
      }
    }
  };
};

/** The sphere around a block of `squareSize` grid spacing and the given height, for ray casts against the moving mesh. */
const blockSphere = (squareSize: number, heightMax: number) =>
  new Sphere(
    // (x, y, z) of the block's centre in the mesh's own space: x east, up, z south.
    new Vector3(
      (BLOCK_SIDE * squareSize) / 2,
      heightMax / 2,
      (-BLOCK_SIDE * squareSize) / 2
    ),
    Math.hypot(
      (BLOCK_SIDE * squareSize) / 2,
      (BLOCK_SIDE * squareSize) / 2,
      heightMax
    )
  );

/**
 * Builds the terrain mesh. The block's south-west corner sits at `position` (default world_1's
 * `TerrainBlock`, `world_1.mis`); the geometry is `buildTerrainGeometry`'s, the material `createTerrainMaterial`'s.
 */
export const createTerrainMesh = async ({
  data,
  loadTexture = (url) => new TextureLoader().loadAsync(url),
  position = [-1024, -1024],
  squareSize = 8,
  textureUrl
}: TerrainMeshOptions): Promise<TerrainMesh> => {
  const textures = await Promise.all(
    data.materials.map((name) => loadTexture(textureUrl(name)))
  );
  const [originX, originY] = position;
  const mesh = new Mesh();
  const lodState = data.createLod?.(squareSize);
  const lod =
    lodState === undefined || lodState instanceof Error ? undefined : lodState;
  const material = createTerrainMaterial(data.alphaMaps, textures);

  mesh.material = material;
  mesh.geometry =
    lod === undefined
      ? fullGeometry(data.heights, squareSize)
      : lodGeometry(lod, squareSize, data.heightMax * HEIGHT_SCALE);
  mesh.frustumCulled = lod === undefined;

  // Torque (x, y) -> three.js (x, -y): the block's corner is its south-west corner.
  mesh.position.set(originX, 0, -originY);

  const driver =
    lod === undefined ? undefined : lodDriver(lod, mesh, [originX, originY]);

  // Until the first frame moves the camera the block is drawn as seen from far above its centre (all coarse).
  driver?.update(
    new Vector3(
      originX + (BLOCK_SIDE * squareSize) / 2,
      10_000,
      -originY - (BLOCK_SIDE * squareSize) / 2
    ),
    512
  );

  /** Releases the mesh resources this factory created. */
  const dispose = () => {
    driver?.dispose();
    mesh.geometry.dispose();
    material.dispose();
  };

  const lodHeights =
    lod === undefined ? undefined : drawnHeightsOf(mesh, squareSize);
  /** One point's cells for `drawnHeight`: its x y, and its height. */
  const one = new Float64Array(2);
  const oneHeight = new Float64Array(1);

  return {
    dispose,
    /** The drawn level-of-detail height under a Torque point, `NaN` without one. */
    drawnHeight: (x: number, y: number) => {
      if (lodHeights === undefined) return Number.NaN;

      one[0] = x;
      one[1] = y;
      lodHeights(one, oneHeight, 1);

      return oneHeight[0] ?? Number.NaN;
    },
    /** The drawn level-of-detail heights under `count` Torque points, `NaN` without one (T-535). */
    drawnHeights: (xy: Float64Array, out: Float64Array, count: number) => {
      if (lodHeights === undefined) out.fill(Number.NaN, 0, count);
      else lodHeights(xy, out, count);
    },
    heightMax: data.heightMax * HEIGHT_SCALE,
    lod: driver,
    mesh
  };
};
