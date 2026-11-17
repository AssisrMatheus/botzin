// T-115: the GUI font's metrics and layout (`gui-font.ts`), against the converted `Arial_14.gft` when `work/` has it
// (`tooling/gft-convert`, T-109's measurements: `Player (1)` advances 47 px, the capital `P` is 8 rows tall).
import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CanvasTexture } from 'three/webgpu';

import { glyphLayout, glyphOf, parseGuiFontMetrics } from './gui-font.ts';
import { glyphBatchGeometry } from './nameplate.ts';

const ROOT = join(import.meta.dir, '../../../..');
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

test('glyph geometry: the black copy of every glyph, then the colour copy one pixel up and left, in one draw', () => {
  const metrics = parseGuiFontMetrics(SYNTHETIC);

  if (metrics instanceof Error) throw metrics;

  const texture = new CanvasTexture();
  // A negative origin puts the second glyph over the first, as real Arial glyphs such as `j` can do: one draw still
  // keeps the order, because WebGPU blends the primitives of a draw in submission order.
  const font = {
    /** Releases the synthetic atlas. */
    dispose: () => {
      texture.dispose();
    },
    height: 32,
    metrics: {
      ...metrics,
      chars: metrics.chars.map((glyph, index) =>
        index === 1 ? { ...glyph, xIncrement: 2, xOrigin: -3 } : glyph
      )
    },
    texture,
    width: 32
  };
  const geometry = glyphBatchGeometry(font, [{ team: 1, text: 'AA' }]);
  const positions = geometry.getAttribute('offset');
  const shades = Array.from(geometry.getAttribute('shade').array);
  const quads = shades.length / 4;

  expect(quads).toBe(4);
  expect(geometry.getIndex()?.count).toBe(quads * 6);
  // Black copy first (shade 0), then the colour copy (shade 1).
  expect(shades).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1]);
  // Each black quad sits one pixel right and down of its colour quad (`bin:0x4e5660`).
  for (const quad of [0, 1]) {
    const black = quad * 4;
    const colour = (quad + 2) * 4;

    expect(positions.getX(black) - positions.getX(colour)).toBe(1);
    expect(positions.getY(black) - positions.getY(colour)).toBe(1);
  }
  geometry.dispose();
  texture.dispose();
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
