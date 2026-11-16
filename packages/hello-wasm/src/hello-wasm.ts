// TypeScript shell side of the hello-world crate (T-023, ADR 0007): it instantiates the module, checks the
// C-ABI exports it needs, and reads the greeting out of linear memory. No wasm-bindgen glue is involved.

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

/** Instantiates the hello-world module from its bytes and returns its API. */
export const loadHelloWasm = async (bytes: BufferSource) => {
  // Typed explicitly: `bun lint`'s type checker loses this overload's return type.
  const instance: WebAssembly.Instance = await WebAssembly.instantiate(
    await WebAssembly.compile(bytes)
  );
  const { exports } = instance;
  const { memory } = exports;

  if (!(memory instanceof WebAssembly.Memory)) {
    return new MissingExportError('memory');
  }

  /** Adds two numbers in Rust (`botzin_hello_add`, wrapping i32). */
  const add = (left: number, right: number) =>
    callNumber(exports, 'botzin_hello_add', left, right);

  /** Reads the greeting's UTF-8 bytes from linear memory and decodes them. */
  const greeting = () => {
    const pointer = callNumber(exports, 'botzin_hello_greeting_ptr');
    const length = callNumber(exports, 'botzin_hello_greeting_len');

    if (typeof pointer !== 'number') {
      return pointer;
    }

    if (typeof length !== 'number') {
      return length;
    }

    return new TextDecoder().decode(
      new Uint8Array(memory.buffer, pointer, length)
    );
  };

  return { add, greeting, ok: true as const };
};
