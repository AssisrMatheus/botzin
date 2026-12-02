import { expect, test } from 'bun:test';

import { GLYPH_COLUMNS, packGlyphBuckets } from './glyph-buckets.ts';

// spec: docs/specs/game/scenes/match.md#the-hud
test('overhanging glyphs share buckets in paint order and slot reuse clears their ranges', () => {
  const table = new Float32Array(GLYPH_COLUMNS * 12 * 2);
  const glyph = {
    height: 4,
    sheet: 0,
    width: 8,
    x: 1,
    xIncrement: 4,
    xOrigin: -1,
    y: 2,
    yOrigin: 3
  };
  const metrics = {
    baseline: 7,
    chars: [glyph],
    height: 8,
    remap: Array.from({ length: 128 }, () => 0)
  };
  const bounds = packGlyphBuckets(table, 1, metrics, 20, 'aa');
  expect(bounds).toEqual({ bottom: 8, left: -5, right: 7, top: 4 });
  const base = GLYPH_COLUMNS * 12;
  expect(Array.from(table.slice(base + 16 * 4, base + 16 * 4 + 2))).toEqual([
    0, 2
  ]);
  expect(
    Array.from(
      table.slice(base + GLYPH_COLUMNS * 8, base + GLYPH_COLUMNS * 8 + 2)
    )
  ).toEqual([1, 22]);
  packGlyphBuckets(table, 1, metrics, 0, '');
  expect(table.every((v) => v === 0)).toBe(true);
});
