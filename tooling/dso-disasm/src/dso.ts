/** Everything the version 33 file holds, with code words already expanded from the compact byte form. */
export type Dso = {
  readonly code: readonly number[];
  readonly functionFloats: readonly number[];
  readonly functionStrings: Uint8Array;
  readonly globalFloats: readonly number[];
  readonly globalStrings: Uint8Array;
  readonly identTable: readonly {
    readonly ips: readonly number[];
    readonly offset: number;
  }[];
  /** `(line, ip)` pairs after the code; `line` is the source line, `ip` the instruction it starts at. */
  readonly lineBreaks: readonly {
    readonly ip: number;
    readonly line: number;
  }[];
  readonly version: number;
};

/** A parse failure: the byte offset and what was wrong. */
export type DsoError = {
  readonly message: string;
  readonly offset: number;
  readonly ok: false;
};

/** Version written by Botzin's compiler (`FUN_0043bb40` stores `0x21`). */
export const DSO_VERSION = 33;

/** Marks a compact code word whose value does not fit one byte; four bytes follow. */
const WIDE_CODE_WORD = 0xff;

/**
 * Parses one `.dso` to its last byte; every count is checked against the bytes left, and trailing bytes are an error.
 * Layout: version, global strings, global floats, function strings, function floats, code, line breaks, idents.
 */
export const readDso = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let position = 0;

  /** Builds the failure value at the current offset. */
  const fail = (message: string) =>
    ({ message, offset: position, ok: false }) as const satisfies DsoError;

  /** Reports whether `size` more bytes exist. */
  const has = (size: number) => size >= 0 && position + size <= bytes.length;

  /** Reads an unsigned 32-bit word; callers call `has(4)` first. */
  const u32 = () => {
    const value = view.getUint32(position, true);

    position += 4;

    return value;
  };

  /** Reads a count-prefixed byte blob (a string table). */
  const blob = (what: string) => {
    if (!has(4)) {
      return fail(`${what}: size is cut off`);
    }

    const size = u32();

    if (!has(size)) {
      return fail(`${what}: ${String(size)} bytes do not fit`);
    }

    const value = bytes.subarray(position, position + size);

    position += size;

    return { ok: true, value } as const;
  };

  /** Reads a count-prefixed table of 64-bit floats. */
  const floats = (what: string) => {
    if (!has(4)) {
      return fail(`${what}: count is cut off`);
    }

    const count = u32();

    if (!has(count * 8)) {
      return fail(`${what}: ${String(count)} floats do not fit`);
    }

    const value = Array.from({ length: count }, () => {
      const float = view.getFloat64(position, true);

      position += 8;

      return float;
    });

    return { ok: true, value } as const;
  };

  if (!has(4)) {
    return fail('file shorter than the version word');
  }

  const version = u32();

  if (version !== DSO_VERSION) {
    return fail(`version ${String(version)}, expected ${String(DSO_VERSION)}`);
  }

  const globalStrings = blob('global strings');

  if (!globalStrings.ok) {
    return globalStrings;
  }

  const globalFloats = floats('global floats');

  if (!globalFloats.ok) {
    return globalFloats;
  }

  const functionStrings = blob('function strings');

  if (!functionStrings.ok) {
    return functionStrings;
  }

  const functionFloats = floats('function floats');

  if (!functionFloats.ok) {
    return functionFloats;
  }

  if (!has(8)) {
    return fail('code size and line pair count are cut off');
  }

  const codeSize = u32();
  const lineBreakPairCount = u32();
  const code: number[] = [];

  for (let index = 0; index < codeSize; index++) {
    if (!has(1)) {
      return fail(
        `code word ${String(index)} of ${String(codeSize)} is cut off`
      );
    }

    const byte = view.getUint8(position++);

    if (byte !== WIDE_CODE_WORD) {
      code.push(byte);
    } else if (has(4)) {
      code.push(u32());
    } else {
      return fail(`wide code word ${String(index)} is cut off`);
    }
  }

  if (!has(lineBreakPairCount * 8)) {
    return fail(`${String(lineBreakPairCount)} line break pairs do not fit`);
  }

  const lineBreaks = Array.from({ length: lineBreakPairCount }, () => {
    const line = u32();

    return { ip: u32(), line };
  });

  if (!has(4)) {
    return fail('ident count is cut off');
  }

  const identCount = u32();
  const identTable: { ips: number[]; offset: number }[] = [];

  for (let index = 0; index < identCount; index++) {
    if (!has(8)) {
      return fail(`ident entry ${String(index)} is cut off`);
    }

    const offset = u32();
    const count = u32();

    if (!has(count * 4)) {
      return fail(
        `ident entry ${String(index)}: ${String(count)} ips do not fit`
      );
    }

    identTable.push({
      ips: Array.from({ length: count }, () => u32()),
      offset
    });
  }

  if (position !== bytes.length) {
    return fail(
      `${String(bytes.length - position)} unread bytes after the ident table`
    );
  }

  return {
    code,
    functionFloats: functionFloats.value,
    functionStrings: functionStrings.value,
    globalFloats: globalFloats.value,
    globalStrings: globalStrings.value,
    identTable,
    lineBreaks,
    ok: true,
    version
  } as const satisfies Dso & { ok: true };
};
