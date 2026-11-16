// Test and debug harness (T-050): instantiates the snapshot module and encodes snapshot JSON into the byte layout
// inside WebAssembly. The simulation module calls the Rust writer directly instead; this surface exists so the
// TypeScript reader is checked against bytes produced in a real WebAssembly instance. No wasm-bindgen glue.

/** Indicates that the Rust writer refused the documents; `reason` is its code (see `botzin_snapshot_error`). */
export class EncodeError extends Error {
  readonly code = 'encode' as const;
  readonly name = 'EncodeError';

  /** Creates the failure from the Rust error code. */
  constructor(readonly reason: number) {
    super(`snapshot writer failed with code ${String(reason)}`);
  }
}

/** Indicates that the module lacks an export the shell needs, or the export returned something unexpected. */
export class ExportError extends Error {
  readonly code = 'export' as const;
  readonly name = 'ExportError';

  /** Creates the failure for one export name. */
  constructor(readonly exportName: string) {
    super(
      `WebAssembly export ${exportName} is missing or returned a non-number`
    );
  }
}

/** Narrows an export to a callable over numbers. */
const isWasmFunction = (
  value: unknown
): value is (...args: number[]) => unknown => typeof value === 'function';

/** Instantiates the snapshot module from its bytes and returns its API. */
export const loadSnapshotWasm = async (bytes: BufferSource) => {
  // Typed explicitly: `bun lint`'s type checker loses this overload's return type.
  const instance: WebAssembly.Instance = await WebAssembly.instantiate(
    await WebAssembly.compile(bytes)
  );
  const { exports } = instance;
  const { memory } = exports;

  if (!(memory instanceof WebAssembly.Memory)) {
    return new ExportError('memory');
  }

  /** Calls an export, throwing for the surrounding `try` to return when it is missing. */
  const call = (name: string, ...args: number[]) => {
    const exported = exports[name];

    if (!isWasmFunction(exported)) {
      throw new ExportError(name);
    }

    return exported(...args);
  };

  /** Calls a numeric export, throwing when the result is not a number. */
  const must = (name: string, ...args: number[]) => {
    const result = call(name, ...args);

    if (typeof result !== 'number') {
      throw new ExportError(name);
    }

    return result;
  };

  /** Copies text into a fresh module buffer; the caller frees it with `botzin_snapshot_dealloc`. */
  const put = (text: string) => {
    const data = new TextEncoder().encode(text);
    const pointer = must('botzin_snapshot_alloc', data.length);

    new Uint8Array(memory.buffer, pointer, data.length).set(data);

    return { length: data.length, pointer };
  };

  /**
   * Encodes a snapshot JSON document into the v3 layout inside the module and copies the bytes out. `content`
   * is the content JSON (its `bots` and `weapons` keys give the content index).
   */
  const encodeJson = (
    content: string,
    snapshot: string,
    options: { readonly skipTail?: boolean } = {}
  ) => {
    const contentBuffer = put(content);
    const snapshotBuffer = put(snapshot);
    let handle = 0;

    try {
      handle = must(
        'botzin_snapshot_encode_json',
        contentBuffer.pointer,
        contentBuffer.length,
        snapshotBuffer.pointer,
        snapshotBuffer.length,
        options.skipTail === true ? 1 : 0
      );

      const error = must('botzin_snapshot_error', handle);

      if (error !== 0) {
        return new EncodeError(error);
      }

      const pointer = must('botzin_snapshot_ptr', handle);
      const length = must('botzin_snapshot_len', handle);

      // A copy, so later growth of linear memory cannot invalidate the bytes.
      return new Uint8Array(memory.buffer.slice(pointer, pointer + length));
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error));
    } finally {
      if (handle !== 0) {
        call('botzin_snapshot_free', handle);
      }

      call(
        'botzin_snapshot_dealloc',
        contentBuffer.pointer,
        contentBuffer.length
      );
      call(
        'botzin_snapshot_dealloc',
        snapshotBuffer.pointer,
        snapshotBuffer.length
      );
    }
  };

  return { encodeJson, ok: true as const };
};
