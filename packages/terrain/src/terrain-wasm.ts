// TypeScript shell side of the terrain crate (T-014, ADR 0007): it instantiates the module, copies a `.ter`
// file into linear memory, and reads the parsed arrays back out. All parsing happens in Rust; the shell only
// moves bytes. No wasm-bindgen glue is involved.

/** Fixed-point scale of a raw height: 11.5 fixed point, `fixedToFloat` is `value * 0.03125` (`terrData.h`). */
export const HEIGHT_SCALE = 0.03125;

/** Number of samples per side of the periodic height field. */
export const SIDE = 256;

/** Terrain data as parsed by Rust, copied out of WebAssembly memory. */
export type TerrainData = {
  /** One opacity map (256 x 256, row-major) per material. */
  alphaMaps: Uint8Array[];
  /**
   * Builds the level-of-detail state for the block at the map's square size, or the error that stopped it. Absent for
   * data that did not come from the WebAssembly loader.
   */
  createLod?: (squareSize: number) => Error | TerrainLod;
  /** Raw material and flag map: bits 0 to 2 base material, bit 7 the persisted modified flag. */
  flags: Uint8Array;
  /** Raw largest height. */
  heightMax: number;
  /** Raw smallest height. */
  heightMin: number;
  /** Raw 11.5 fixed-point heights, 256 x 256, row-major. */
  heights: Uint16Array;
  /** Material paths in layer order. */
  materials: string[];
};

/**
 * The terrain's chunk level of detail (T-112, `lod.rs`): the original's levels and triangles for a camera. The Rust side
 * owns the rule and the triangulation; the shell copies the arrays it produced into GPU buffers.
 */
export type TerrainLod = {
  /** Most vertices and indices an update can produce, for sizing the destination arrays. */
  capacity: { indices: number; vertices: number };
  /** Copies the last update into the destination arrays (sized by `capacity`). Allocates nothing. */
  copyTo: (
    positions: Float32Array,
    uvs: Float32Array,
    normals: Float32Array,
    indices: Uint32Array
  ) => void;
  /** Releases the Rust state; the object is unusable afterwards. */
  dispose: () => void;
  /** The pixel error of the rule for a screen error and `dglProjectRadius(1, 1)` (`bin:0x6258dd..0x62591e`). */
  pixelError: (screenError: number, worldToScreen: number) => number;
  /**
   * Selects the chunk levels for a camera in the block's own Torque space (x east, y north, z up) and rebuilds the
   * triangles. Allocates nothing.
   */
  update: (
    x: number,
    y: number,
    z: number,
    pixelError: number
  ) => TerrainLodFrame;
};

/** The result of one level-of-detail update: how much of the arrays the frame uses. */
export type TerrainLodFrame = {
  /** Indices in use (a multiple of three). */
  indexCount: number;
  /** Vertices in use. */
  vertexCount: number;
};

/** Indicates that an export returned something other than a number. */
export class BadReturnError extends Error {
  readonly code = 'bad-return' as const;
  readonly name = 'BadReturnError';

  /** Creates the failure for one export name. */
  constructor(readonly exportName: string) {
    super(`WebAssembly export ${exportName} did not return a number`);
  }
}

/** Indicates that the module lacks an export the shell needs, or has it with the wrong kind. */
export class MissingExportError extends Error {
  readonly code = 'missing-export' as const;
  readonly name = 'MissingExportError';

  /** Creates the failure for one export name. */
  constructor(readonly exportName: string) {
    super(`WebAssembly export ${exportName} is missing or has the wrong kind`);
  }
}

/** Indicates that the Rust parser rejected the file. */
export class TerrainParseError extends Error {
  readonly code = 'terrain-parse' as const;
  readonly name = 'TerrainParseError';

  /** Creates the failure from the Rust error code (`botzin_terrain_error`). */
  constructor(readonly reason: number) {
    super(`terrain file rejected by the parser (code ${String(reason)})`);
  }
}

/**
 * Narrows an export to a callable. WebAssembly functions only take and return numbers here, which the
 * compiler cannot know, so each result is still checked by `callNumber`.
 */
const isWasmFunction = (
  value: unknown
): value is (...args: number[]) => unknown => typeof value === 'function';

/** Calls one numeric export and checks that it returned a number. */
const callNumber = (
  exports: WebAssembly.Exports,
  name: string,
  ...args: number[]
) => {
  const exported = exports[name];

  if (!isWasmFunction(exported)) {
    return new MissingExportError(name);
  }

  const result = exported(...args);

  return typeof result === 'number' ? result : new BadReturnError(name);
};

/** Instantiates the terrain module from its bytes and returns its API. */
export const loadTerrainWasm = async (bytes: BufferSource) => {
  // Typed explicitly: `bun lint`'s type checker loses this overload's return type.
  const instance: WebAssembly.Instance = await WebAssembly.instantiate(
    await WebAssembly.compile(bytes)
  );
  const { exports } = instance;
  const { memory } = exports;

  if (!(memory instanceof WebAssembly.Memory)) {
    return new MissingExportError('memory');
  }

  /** Calls a numeric export and throws on a bad return, for use inside one `try` that returns the error. */
  const must = (name: string, ...args: number[]) => {
    const result = callNumber(exports, name, ...args);

    if (typeof result !== 'number') {
      throw result;
    }

    return result;
  };

  /** Copies `length` bytes at `pointer` out of linear memory, so later growth cannot invalidate them. */
  const copy = (pointer: number, length: number) =>
    memory.buffer.slice(pointer, pointer + length);

  /** Builds the Rust level-of-detail state for a copy of the block's heights. */
  const createLod = (heights: Uint16Array, squareSize: number) => {
    let input = 0;
    const bytes = heights.length * 2;

    try {
      input = must('botzin_terrain_alloc', bytes);
      new Uint8Array(memory.buffer, input, bytes).set(
        new Uint8Array(heights.buffer, heights.byteOffset, bytes)
      );

      const handle = must(
        'botzin_terrain_lod_create',
        input,
        bytes,
        squareSize
      );

      if (handle === 0) {
        return new Error('the terrain heights are not a whole block');
      }

      const capacity = {
        indices: must('botzin_terrain_lod_max_indices'),
        vertices: must('botzin_terrain_lod_max_vertices')
      };
      // The arrays are reserved at their largest size, so their addresses never change; the views are rebuilt only
      // when the module's memory grew and replaced its buffer.
      let viewed: ArrayBuffer | SharedArrayBuffer | undefined;
      let sources: {
        indices: Uint32Array;
        normals: Float32Array;
        positions: Float32Array;
        uvs: Float32Array;
      } = {
        indices: new Uint32Array(0),
        normals: new Float32Array(0),
        positions: new Float32Array(0),
        uvs: new Float32Array(0)
      };
      const frame: TerrainLodFrame = { indexCount: 0, vertexCount: 0 };
      let live = true;

      const lod: TerrainLod = {
        capacity,
        /** Copies the last update's arrays into the destination. */
        copyTo: (positions, uvs, normals, indices) => {
          if (!live) {
            return;
          }

          if (viewed !== memory.buffer) {
            viewed = memory.buffer;
            sources = {
              indices: new Uint32Array(
                memory.buffer,
                must('botzin_terrain_lod_indices_ptr', handle),
                capacity.indices
              ),
              normals: new Float32Array(
                memory.buffer,
                must('botzin_terrain_lod_normals_ptr', handle),
                capacity.vertices * 3
              ),
              positions: new Float32Array(
                memory.buffer,
                must('botzin_terrain_lod_positions_ptr', handle),
                capacity.vertices * 3
              ),
              uvs: new Float32Array(
                memory.buffer,
                must('botzin_terrain_lod_uvs_ptr', handle),
                capacity.vertices * 2
              )
            };
          }

          positions.set(sources.positions.subarray(0, frame.vertexCount * 3));
          uvs.set(sources.uvs.subarray(0, frame.vertexCount * 2));
          normals.set(sources.normals.subarray(0, frame.vertexCount * 3));
          indices.set(sources.indices.subarray(0, frame.indexCount));
        },
        /** Releases the Rust state once. */
        dispose: () => {
          if (live) {
            live = false;
            callNumber(exports, 'botzin_terrain_lod_free', handle);
          }
        },
        /** The rule's pixel error, computed in Rust. */
        pixelError: (screenError, worldToScreen) =>
          must('botzin_terrain_lod_pixel_error', screenError, worldToScreen),
        /** Selects the levels for the camera and rebuilds the triangles. */
        update: (x, y, z, pixelError) => {
          frame.vertexCount = live
            ? must('botzin_terrain_lod_update', handle, x, y, z, pixelError)
            : 0;
          frame.indexCount = live
            ? must('botzin_terrain_lod_index_count', handle)
            : 0;

          return frame;
        }
      };

      return lod;
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error));
    } finally {
      if (input !== 0) {
        callNumber(exports, 'botzin_terrain_dealloc', input, bytes);
      }
    }
  };

  /** Parses a `.ter` file in Rust and returns the arrays it holds; the Rust handle is freed before returning. */
  const loadTerrain = (file: Uint8Array) => {
    let input = 0;
    let handle = 0;

    try {
      input = must('botzin_terrain_alloc', file.length);
      new Uint8Array(memory.buffer, input, file.length).set(file);

      const reason = must('botzin_terrain_error', input, file.length);

      if (reason !== 0) {
        return new TerrainParseError(reason);
      }

      handle = must('botzin_terrain_load', input, file.length);

      const cells = must('botzin_terrain_cells');
      const sharedHeights = new Uint16Array(
        copy(must('botzin_terrain_heights_ptr', handle), cells * 2)
      );
      const decoder = new TextDecoder();
      const count = must('botzin_terrain_material_count', handle);
      const materials = Array.from({ length: count }, (_, index) =>
        decoder.decode(
          copy(
            must('botzin_terrain_material_name_ptr', handle, index),
            must('botzin_terrain_material_name_len', handle, index)
          )
        )
      );
      const data: TerrainData = {
        alphaMaps: Array.from(
          { length: count },
          (_, index) =>
            new Uint8Array(
              copy(must('botzin_terrain_alpha_ptr', handle, index), cells)
            )
        ),
        /** Builds the level-of-detail state for the block. */
        createLod: (squareSize) => createLod(sharedHeights, squareSize),
        flags: new Uint8Array(
          copy(must('botzin_terrain_flags_ptr', handle), cells)
        ),
        heightMax: must('botzin_terrain_height_max', handle),
        heightMin: must('botzin_terrain_height_min', handle),
        heights: sharedHeights,
        materials
      };

      return data;
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error));
    } finally {
      if (handle !== 0) {
        callNumber(exports, 'botzin_terrain_free', handle);
      }

      if (input !== 0) {
        callNumber(exports, 'botzin_terrain_dealloc', input, file.length);
      }
    }
  };

  return { loadTerrain, ok: true as const };
};
