// T-115: the GUI font's metrics and layout (`gui-font-metrics.ts`), against the converted `Arial_14.gft` when `work/` has it
// (`tooling/gft-convert`, T-109's measurements: `Player (1)` advances 47 px, the capital `P` is 8 rows tall).
import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  glyphLayout,
  glyphOf,
  parseGuiFontMetrics
} from './gui-font-metrics.ts';

const ROOT = join(import.meta.dir, '../../../../..');
const CONVERTED = join(ROOT, 'work/converted/client/ui/cache/Arial_14.json');

/** A two-glyph font: a space (advance 3, no ink) and `A` (advance 6, 5 rows). */
const SYNTHETIC = JSON.stringify({
  baseline: 11,
  chars: [
    [0, 0, 0, 0, 0, 0, 0, 3],
    [0, 1, 0, 5, 5, 0, 5, 6]
  ],
  height: 14,
  remap: Array.from({ length: 256 }, (_, code) =>
    code === 32 ? 0 : code === 65 ? 1 : -1
  )
});

test('layout sums whole-pixel increments and skips characters without a glyph', () => {
  const metrics = parseGuiFontMetrics(SYNTHETIC);

  if (metrics instanceof Error) {
    throw metrics;
  }

  expect(glyphLayout(metrics, 'A A')).toEqual({ width: 15, xs: [0, 6, 9] });
  expect(glyphLayout(metrics, 'AZ').width).toBe(6);
  expect(glyphLayout(metrics, '').width).toBe(0);
  expect(glyphOf(metrics, 65)?.height).toBe(5);
  expect(glyphOf(metrics, 66)).toBeUndefined();
});

test('malformed metrics are an error value', () => {
  expect(parseGuiFontMetrics('{}')).toBeInstanceOf(Error);
});

test('metrics whose `chars` is not an array are an error value, not a throw', () => {
  const text = JSON.stringify({
    baseline: 11,
    chars: { length: 0 },
    height: 14,
    remap: []
  });

  expect(parseGuiFontMetrics(text)).toBeInstanceOf(Error);
});

test('an astral character is one code point: one pen position, no advance without a glyph', () => {
  const metrics = parseGuiFontMetrics(SYNTHETIC);

  if (metrics instanceof Error) {
    throw metrics;
  }

  // U+1F600 is two UTF-16 units; walking it by unit would add a pen position for its low surrogate.
  expect(glyphLayout(metrics, 'A\u{1F600}A')).toEqual({
    width: 12,
    xs: [0, 6, 6]
  });
});

test.skipIf(!existsSync(CONVERTED))(
  'Arial_14: `Player (1)` is 47 px wide and the P is 8 rows (T-109)',
  () => {
    const metrics = parseGuiFontMetrics(readFileSync(CONVERTED, 'utf8'));

    if (metrics instanceof Error) {
      throw metrics;
    }

    const layout = glyphLayout(metrics, 'Player (1)');

    expect(layout.width).toBe(47);
    expect(layout.xs).toEqual([0, 6, 8, 14, 20, 26, 30, 33, 37, 43]);
    expect(glyphOf(metrics, 80)?.height).toBe(8);
    expect([metrics.height, metrics.baseline]).toEqual([14, 11]);
  }
);
