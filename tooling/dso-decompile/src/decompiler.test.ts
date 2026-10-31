import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { firstDifference } from './compare.ts';
import { compileScript } from './compiler.ts';
import { decompileBytes } from './decompiler.ts';
import { printScript } from './printer.ts';
import { roundTrip } from './roundtrip.ts';

/** Compiles `source`, decompiles the bytes, prints them and compiles the text again; returns both compiles. */
const cycle = (source: string) => {
  const first = compileScript(source);

  if (!('ok' in first)) {
    throw first;
  }

  const decompiled = decompileBytes(first.bytes);

  if (!('ok' in decompiled)) {
    throw decompiled;
  }

  const printed = printScript(decompiled.statements);
  const second = compileScript(printed.text);

  if (!('ok' in second)) {
    throw second;
  }

  return { decompiled, first: first.bytes, printed, second: second.bytes };
};

/** Script text that uses every construct the decompiler has a rule for. */
const SAMPLE = `$g = 5;
for ($i = 0; $i < 3; $i++) {
  if ($i == 1) continue;
  $g += $i;
}
while ($g > 0) { $g--; if ($g == 2) break; }
function a::b(%x, %y) {
  for (%i = 0; %i < 10; %i++) {
    if (%i == 3) { continue; }
    if (%i == 7) break;
    %x += %i;
  }
  for (%i = 0; %i < 10; %j = 1) {
    %i++;
    if (%i == 3) continue;
  }
  while (%x) {
    if (%x > 3) { %x--; } else if (%x == 2) { break; } else { %x -= 2; }
  }
  %s = %x > 1 ? "big" : "small";
  %t = %x SPC %y @ "z" TAB %s NL "end";
  %u = %x || %y && !%x;
  %a[1,2] = %b[%x] + 1;
  %a[%x] += 3;
  %o = new SimGroup(Foo : Bar, 1, 2) { x = 1; y[2] = "a"; new Item() { z = %x; }; };
  %o.name = "n";
  %o.cnt++;
  %o.arr[1] += 2;
  return %o.getName() $= "a" || %o.cnt != 3;
}
datablock ItemData(Abc : Def) { a = 1; b = "x"; };
switch ($g) { case 1 or 2: $h = 1; case 3: $h = 2; default: $h = 3; }
package P { function f() { return 1; } function g() { } };
function h() {
  switch$ ($g) { case "a": %q = 1; default: %q = 2; }
  %v = -%x * (3 + 2);
  %w = !(%x $= %y);
  %n = (%x ? 1 : 2) + 3;
  %f = 1.5 + "2";
  %k = 0xff;
  %e = %x ? %y ? 1 : 2 : 3;
  %z = %c ? 1 : 2;
}
`;

describe('decompile then compile', () => {
  test('is byte-identical for a script that uses every construct', () => {
    const { first, second } = cycle(SAMPLE);

    expect(firstDifference(first, second)).toBeNull();
  });

  test('puts each statement of a function back on the line the line table records', () => {
    const source =
      'function f() {\n  $a = 1;\n\n\n  if ($a) {\n    $b = 2;\n  }\n}\n';
    const { printed } = cycle(source);
    const lines = printed.text.split('\n');

    expect(printed.violations).toEqual([]);
    expect(lines[1]).toContain('$a = 1;');
    expect(lines[4]).toContain('if ($a)');
    expect(lines[5]).toContain('$b = 2;');
  });

  test('names a parameter the compiler never wrote to the string table with the right length', () => {
    const { decompiled } = cycle('function f(%ab, %cdef) { }');

    expect(decompiled.synthesized).toHaveLength(2);
    expect(decompiled.synthesized[0]?.name).toHaveLength(3);
    expect(decompiled.synthesized[0]?.name.startsWith('%')).toBe(true);
  });

  test('the oracle fails when the decompiled text changes meaning', () => {
    const { first, printed } = cycle(
      'function f() {\n  if ($a == 3) {\n    $b = 2;\n  }\n}\n'
    );
    const changed = compileScript(printed.text.replace('3.0', '4.0'));

    expect(
      'ok' in changed && firstDifference(first, changed.bytes)?.section
    ).toBe('function floats');
  });

  test('refuses a file that does not decode', () => {
    expect('ok' in decompileBytes(new Uint8Array([33, 0, 0, 0]))).toBe(false);
  });
});

const corpus = resolve(import.meta.dir, '../../../work/scripts/embedded');

describe('corpus round trip (own compiler)', () => {
  test.skipIf(!existsSync(corpus))(
    'every embedded DSO decompiles and recompiles byte-identical',
    () => {
      const out = mkdtempSync(join(tmpdir(), 'dso-decompile-'));

      try {
        const outcomes = roundTrip(corpus, out);

        expect(outcomes.length).toBeGreaterThan(0);
        expect(outcomes.filter((outcome) => !outcome.pass)).toEqual([]);
      } finally {
        rmSync(out, { force: true, recursive: true });
      }
    },
    60_000
  );
});
