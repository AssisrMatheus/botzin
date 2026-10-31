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
  const instance = await WebAssembly.instantiate(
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
        flags: new Uint8Array(
          copy(must('botzin_terrain_flags_ptr', handle), cells)
        ),
        heightMax: must('botzin_terrain_height_max', handle),
        heightMin: must('botzin_terrain_height_min', handle),
        heights: new Uint16Array(
          copy(must('botzin_terrain_heights_ptr', handle), cells * 2)
        ),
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
