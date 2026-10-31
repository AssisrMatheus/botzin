import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { checkFile, checkTable, listDsos } from './check.ts';
import { disassemble, formatInstruction } from './disasm.ts';
import { type Dso, readDso } from './dso.ts';
import { OPCODE_TABLE, opcodeEntry } from './opcodes.ts';

/** Serialises a DSO the way `CodeBlock::compile` does (`FUN_0043bb40`), for round-trip tests. */
const build = (parts: {
  code: number[];
  globalFloats?: number[];
  globalStrings?: string;
  idents?: [number, number[]][];
  lines?: [number, number][];
}) => {
  const bytes: number[] = [];
  /** Appends one little-endian word. */
  const u32 = (value: number) => {
    bytes.push(
      value & 0xff,
      (value >>> 8) & 0xff,
      (value >>> 16) & 0xff,
      value >>> 24
    );
  };
  const strings = Array.from(
    new TextEncoder().encode(parts.globalStrings ?? '')
  );

  u32(33);
  u32(strings.length);
  bytes.push(...strings);
  u32(parts.globalFloats?.length ?? 0);

  for (const float of parts.globalFloats ?? []) {
    bytes.push(...new Uint8Array(new Float64Array([float]).buffer));
  }

  u32(0);
  u32(0);
  u32(parts.code.length);
  u32(parts.lines?.length ?? 0);

  for (const word of parts.code) {
    if (word < 0xff) {
      bytes.push(word);
    } else {
      bytes.push(0xff);
      u32(word);
    }
  }

  for (const [line, ip] of parts.lines ?? []) {
    u32(line);
    u32(ip);
  }

  u32(parts.idents?.length ?? 0);

  for (const [offset, ips] of parts.idents ?? []) {
    u32(offset);
    u32(ips.length);
    ips.forEach(u32);
  }

  return new Uint8Array(bytes);
};

/** Parses bytes that must be valid. */
const parse = (bytes: Uint8Array) => {
  const dso = readDso(bytes);

  if (!dso.ok) {
    throw new Error(dso.message);
  }

  return dso as Dso;
};

describe('frozen table', () => {
  test('83 rows, numbered, each citing a handler inside the interpreter', () => {
    expect(OPCODE_TABLE.opcodes).toHaveLength(83);
    expect(checkTable()).toEqual([]);
  });

  test('the dispatch bound rejects opcode 83', () => {
    expect(opcodeEntry(82)?.name).toBe('OP_BREAK');
    expect(opcodeEntry(83)).toBeUndefined();
  });
});

describe('readDso', () => {
  test('expands wide code words and reads every table', () => {
    const dso = parse(
      build({
        code: [65, 300, 13],
        globalFloats: [1.5],
        globalStrings: 'a\0',
        idents: [[0, []]],
        lines: [[1, 0]]
      })
    );

    expect(dso.code).toEqual([65, 300, 13]);
    expect(dso.globalFloats).toEqual([1.5]);
    expect(dso.lineBreaks).toEqual([{ ip: 0, line: 1 }]);
  });

  test('rejects a wrong version, truncation and trailing bytes', () => {
    const good = build({ code: [13] });
    const wrong = good.slice();

    wrong[0] = 36;

    expect(readDso(wrong).ok).toBe(false);
    expect(readDso(good.subarray(0, good.length - 2)).ok).toBe(false);
    expect(readDso(new Uint8Array([...good, 0])).ok).toBe(false);
  });
});

describe('disassemble', () => {
  test('decodes a function with a variable argument list and checks its end ip', () => {
    const dso = parse(
      build({
        code: [0, 0, 0, 0, 1, 11, 2, 0, 0, 13, 13],
        globalStrings: 'f\0',
        idents: [[0, [1, 8]]]
      })
    );
    const result = disassemble(dso);

    expect(result.problems).toEqual([]);
    expect(result.instructions.map((instruction) => instruction.name)).toEqual([
      'OP_FUNC_DECL',
      'OP_RETURN',
      'OP_RETURN'
    ]);
    const [first] = result.instructions;

    expect(first && formatInstruction(dso, first)).toContain('@"f"');
  });

  test('reports out-of-range string, float, jump and ident operands', () => {
    const dso = parse(
      build({
        code: [68, 9, 66, 4, 12, 99, 36, 7, 13],
        globalFloats: [1],
        globalStrings: 'a\0',
        lines: [[1, 3]]
      })
    );
    const messages = disassemble(dso).problems.map(
      (problem) => problem.message
    );

    expect(
      messages.some((message) => message.includes('string offset 9'))
    ).toBe(true);
    expect(messages.some((message) => message.includes('float index 4'))).toBe(
      true
    );
    expect(messages.some((message) => message.includes('jump target 99'))).toBe(
      true
    );
    expect(
      messages.some((message) => message.includes('not in the ident table'))
    ).toBe(true);
    expect(messages.some((message) => message.includes('line 1'))).toBe(true);
  });

  test('stops on an opcode outside the dispatch table', () => {
    const result = disassemble(parse(build({ code: [83, 13] })));

    expect(result.ok).toBe(false);
    expect(result.problems[0]?.message).toContain('opcode 83');
  });
});

describe('embedded corpus (T-021 oracle)', () => {
  const root = resolve(import.meta.dirname, '../../../work/scripts/embedded');

  test.skipIf(!existsSync(root))(
    'all 160 DSOs decode to EOF with every operand in range',
    () => {
      const files = listDsos(root);
      const failures = files
        .map(checkFile)
        .filter((result) => result.problems.length > 0);

      expect(files).toHaveLength(160);
      expect(failures).toEqual([]);
    }
  );
});
