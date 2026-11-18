// Copies scene content into the Rust foliage generator and its records back to the renderer.
import {
  BufferAttribute,
  BufferGeometry,
  InterleavedBufferAttribute,
  Mesh,
  type Object3D,
  Vector3
} from 'three/webgpu';

import type {
  FoliageFields,
  FoliageItem,
  TerrainGround
} from './foliage-placement.ts';

import { fetchDevBytes } from '../../engine/assets/dev-assets.ts';

/** Input or output at the WebAssembly boundary was invalid. */
export class FoliageWasmError extends Error {
  readonly name = 'FoliageWasmError';
}

/** Copies each collision mesh triangle from scene space into Torque world coordinates. */
const staticTriangles = (statics: Object3D) => {
  const values: number[] = [];
  const point = new Vector3();
  statics.updateMatrixWorld(true);
  statics.traverse((node) => {
    if (node.userData.role !== 'collision') return;
    node.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      const geometry: unknown = child.geometry;
      if (!(geometry instanceof BufferGeometry)) return;
      const positions: unknown = geometry.getAttribute('position');
      const indices = geometry.getIndex();
      if (
        !(positions instanceof BufferAttribute) &&
        !(positions instanceof InterleavedBufferAttribute)
      )
        return;
      const count = indices?.count ?? positions.count;
      for (let index = 0; index + 2 < count; index += 3) {
        for (let corner = 0; corner < 3; corner += 1) {
          const vertex = indices?.getX(index + corner) ?? index + corner;
          point
            .fromBufferAttribute(positions, vertex)
            .applyMatrix4(child.matrixWorld);
          values.push(point.x, -point.z, point.y);
        }
      }
    });
  });
  return values;
};

/** Encodes the replicator fields and scene content for `botzin_terrain_foliage_create`. */
const encode = (
  fields: FoliageFields,
  terrain: TerrainGround,
  statics: Object3D
) => {
  const triangles = staticTriangles(statics);
  const water = terrain.water ?? [];
  const buffer = new ArrayBuffer(
    20 +
      15 * 4 +
      terrain.heights.length * 2 +
      triangles.length * 4 +
      (water.length === 0 ? 0 : 4 + water.length * 5 * 4)
  );
  const view = new DataView(buffer);
  let cursor = 0;
  /** Writes a little-endian word. */
  const word = (value: number) => {
    view.setUint32(cursor, value, true);
    cursor += 4;
  };
  /** Writes a little-endian float. */
  const float = (value: number) => {
    view.setFloat32(cursor, value, true);
    cursor += 4;
  };
  const flags =
    Number(fields.allowOnTerrain) |
    (Number(fields.allowOnInteriors) << 1) |
    (Number(fields.allowOnStatics) << 2) |
    (Number(fields.allowOnWater) << 3) |
    (Number(fields.allowWaterSurface) << 4) |
    (Number(fields.fixAspectRatio) << 5) |
    (Number(fields.fixSizeToMax) << 6) |
    (Number(fields.randomFlip) << 7);
  word(fields.seed);
  word(fields.foliageCount);
  word(fields.foliageRetries);
  word(flags);
  word(triangles.length / 9);
  for (const value of [
    fields.position[0],
    fields.position[1],
    fields.innerRadiusX,
    fields.innerRadiusY,
    fields.outerRadiusX,
    fields.outerRadiusY,
    fields.minWidth,
    fields.maxWidth,
    fields.minHeight,
    fields.maxHeight,
    fields.offsetZ,
    fields.allowedTerrainSlope,
    ...terrain.origin,
    terrain.squareSize
  ])
    float(value);
  for (const height of terrain.heights) {
    view.setUint16(cursor, height, true);
    cursor += 2;
  }
  for (const value of triangles) float(value);
  // The optional water section: a block count, then the low corner, the high corner and the surface of each block.
  if (water.length > 0) {
    word(water.length);
    for (const block of water) {
      for (const value of [...block.min, ...block.max, block.surface]) {
        float(value);
      }
    }
  }
  return new Uint8Array(buffer);
};

/** Loads the terrain module and produces foliage instance records from the supplied creation-time content. */
export const placeFoliageWasm = async (
  fields: FoliageFields,
  terrain: TerrainGround,
  statics: Object3D
) => {
  if (fields.rotation[3] !== 0)
    return new FoliageWasmError(
      'a rotated foliage replicator is not supported'
    );
  if (terrain.heights.length !== 256 * 256)
    return new FoliageWasmError(
      'the foliage terrain has an invalid height map'
    );
  const bytes = await fetchDevBytes('/terrain.wasm');
  if (bytes instanceof Error) return bytes;
  const module = await WebAssembly.compile(bytes);
  // Typed explicitly: `bun lint`'s type checker loses this overload's return type.
  const instance: WebAssembly.Instance = await WebAssembly.instantiate(module);
  const { exports } = instance;
  const { memory } = exports;
  if (!(memory instanceof WebAssembly.Memory))
    return new FoliageWasmError('terrain WASM has no memory');
  /** Narrows a WASM export to a numeric-argument function. */
  const isFunction = (
    value: unknown
  ): value is (...args: number[]) => unknown => typeof value === 'function';
  /** Calls a numeric terrain export. */
  const call = (name: string, ...args: number[]) => {
    const fn = exports[name];
    if (!isFunction(fn))
      throw new FoliageWasmError(`missing WASM export ${name}`);
    const result: unknown = fn(...args);
    if (typeof result !== 'number')
      throw new FoliageWasmError(`invalid WASM result ${name}`);
    return result;
  };
  /** Calls an export that releases an owned buffer or handle. */
  const release = (name: string, ...args: number[]) => {
    const fn = exports[name];
    if (!isFunction(fn))
      throw new FoliageWasmError(`missing WASM export ${name}`);
    fn(...args);
  };
  const input = encode(fields, terrain, statics);
  let handle = 0,
    pointer = 0;
  try {
    pointer = call('botzin_terrain_alloc', input.length);
    new Uint8Array(memory.buffer, pointer, input.length).set(input);
    handle = call('botzin_terrain_foliage_create', pointer, input.length);
    if (!handle) return new FoliageWasmError('invalid foliage content');
    const count = call('botzin_terrain_foliage_count', handle);
    const records = new Float32Array(
      memory.buffer,
      call('botzin_terrain_foliage_ptr', handle),
      count * 6
    );
    const items: FoliageItem[] = [];
    for (let index = 0; index < count; index += 1) {
      const offset = index * 6;
      const [x, y, z, width, height, flipped] = records.subarray(
        offset,
        offset + 6
      );
      if (
        x === undefined ||
        y === undefined ||
        z === undefined ||
        width === undefined ||
        height === undefined ||
        flipped === undefined
      )
        return new FoliageWasmError('truncated foliage output');
      items.push({
        flipped: flipped !== 0,
        height,
        width,
        x,
        y,
        z
      });
    }
    return items;
  } catch (error) {
    return error instanceof Error ? error : new FoliageWasmError(String(error));
  } finally {
    if (handle) release('botzin_terrain_foliage_free', handle);
    if (pointer) release('botzin_terrain_dealloc', pointer, input.length);
  }
};
