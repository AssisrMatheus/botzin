import { disassemble } from '@botzin/dso-disasm/src/disasm.ts';
import { readDso } from '@botzin/dso-disasm/src/dso.ts';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { firstDifference } from './compare.ts';
import { compileScript, formatG } from './compiler.ts';
import { tokenize } from './lexer.ts';
import { parseScript } from './parser.ts';

/** Compiles script text and reads the result back with the DSO reader. */
const compileAndRead = (source: string) => {
  const compiled = compileScript(source);

  if (!('ok' in compiled)) {
    throw compiled;
  }

  const dso = readDso(compiled.bytes);

  if (!dso.ok) {
    throw new Error(dso.message);
  }

  return { bytes: compiled.bytes, disassembly: disassemble(dso), dso };
};

/** Names of the instructions of a compiled script, without the `OP_` prefix. */
const opNames = (source: string) =>
  compileAndRead(source).disassembly.instructions.map((instruction) =>
    instruction.name.replace('OP_', '')
  );

describe('oracle protection', () => {
  test('INV-ORACLE: the compiler, parser, lexer and AST never import the DSO reader or the decompiler', () => {
    const forbidden =
      /from '(?:@botzin\/dso-disasm\/src\/(?:check|disasm|dso)\.ts|\.\/(?:compare|decompiler|printer|roundtrip)\.ts|node:fs)'/;

    for (const name of ['compiler', 'parser', 'lexer', 'ast']) {
      const text = readFileSync(resolve(import.meta.dir, `${name}.ts`), 'utf8');

      expect(forbidden.test(text)).toBe(false);
    }
  });
});

describe('lexer', () => {
  test('reads escapes, separators, numbers and tags as the stock scanner does', () => {
    const tokens = tokenize(`$a = "q\\"\\x41\\n" SPC 'tag' 0x1F 1.5e3 true;`);

    expect(tokens.map((token) => [token.kind, token.text])).toEqual([
      ['var', '$a'],
      ['punct', '='],
      ['str', 'q"A\n'],
      ['punct', '@'],
      ['tag', 'tag'],
      ['int', '0x1F'],
      ['float', '1.5e3'],
      ['int', 'true'],
      ['punct', ';'],
      ['eof', '']
    ]);
    expect(tokens[3]?.number).toBe(32);
    expect(tokens[5]?.number).toBe(31);
  });

  test('a variable name takes `::` inside but not a trailing colon', () => {
    const tokens = tokenize('$A::b ? %x:%y');

    expect(tokens.map((token) => token.text)).toEqual([
      '$A::b',
      '?',
      '%x',
      ':',
      '%y',
      ''
    ]);
  });
});

describe('parser', () => {
  test('binds `*` tighter than `+` and chains `?:` to the left', () => {
    const parsed = parseScript('%a = 1 + 2 * 3; %b = %c ? 1 : 2 ? 3 : 4;');

    expect('ok' in parsed).toBe(true);

    if (!('ok' in parsed)) {
      return;
    }

    const [first, second] = parsed.statements;

    expect(
      first?.kind === 'expr' &&
        first.expr.kind === 'assign' &&
        first.expr.expr.kind
    ).toBe('fbin');
    expect(
      first?.kind === 'expr' &&
        first.expr.kind === 'assign' &&
        first.expr.expr.kind === 'fbin' &&
        first.expr.expr.right.kind
    ).toBe('fbin');
    expect(
      second?.kind === 'expr' &&
        second.expr.kind === 'assign' &&
        second.expr.expr.kind === 'cond' &&
        second.expr.expr.test.kind
    ).toBe('cond');
  });

  test('rejects a bare expression statement, as the grammar does', () => {
    expect('ok' in parseScript('%a + 1;')).toBe(false);
  });
});

describe('compiler', () => {
  test('compiles `return %a + 1;` with the float path and a string conversion', () => {
    expect(opNames('function f(%a) { return %a + 1; }')).toEqual([
      'FUNC_DECL',
      'LOADIMMED_FLT',
      'SETCURVAR',
      'LOADVAR_FLT',
      'ADD',
      'FLT_TO_STR',
      'RETURN',
      'RETURN',
      'RETURN'
    ]);
  });

  test('records a line pair for each statement of a function, and none for global code', () => {
    const { dso } = compileAndRead(
      '$g = 1;\nfunction f() {\n  $a = 1;\n\n  $b = 2;\n}\n'
    );

    expect(dso.lineBreaks.map((pair) => pair.line)).toEqual([3, 5]);
  });

  test('lists the ips of a repeated identifier first, last, then the middle ones (stock ident table order)', () => {
    const { dso } = compileAndRead('$a = 1; $a = 2; $a = 3;');

    expect(dso.identTable).toHaveLength(1);
    expect(dso.identTable[0]?.ips).toEqual([3, 15, 9]);
  });

  test('an unused parameter name is not written to the string table, but its offset is', () => {
    const { dso } = compileAndRead('function f(%unused) { }');
    const offsets = dso.identTable.map((entry) => entry.offset);

    expect(new TextDecoder().decode(dso.globalStrings)).not.toContain('unused');
    expect(Math.max(...offsets)).toBeGreaterThanOrEqual(
      dso.globalStrings.length
    );
  });

  test('pads a short tagged string to seven bytes', () => {
    const { dso } = compileAndRead("function f() { return 'ab'; }");

    expect(Array.from(dso.functionStrings)).toEqual([
      97, 98, 0, 0xce, 0xce, 0xce, 0xce
    ]);
  });

  test('formats float constants like printf %g', () => {
    expect(formatG(0.5)).toBe('0.5');
    expect(formatG(100_000)).toBe('100000');
    expect(formatG(1_000_000)).toBe('1e+06');
    expect(formatG(0.0001)).toBe('0.0001');
    expect(formatG(0.000_01)).toBe('1e-05');
    expect(formatG(-2.5)).toBe('-2.5');
  });

  test('a compile that differs in one string constant is reported in the global strings section', () => {
    const left = compileAndRead('$a = "one";').bytes;
    const right = compileAndRead('$a = "two";').bytes;
    const difference = firstDifference(left, right);

    expect(difference?.section).toBe('global strings');
    expect(firstDifference(left, left)).toBeNull();
  });
});
