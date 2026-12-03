import type { GuiFontMetrics } from '../../../shell/hud/gui-font-metrics.ts';

import { glyphLayout, glyphOf } from '../../../shell/hud/gui-font-metrics.ts';

/** Columns in each of the three layout rows (bucket range, glyph bounds, atlas origin). */
export const GLYPH_COLUMNS = 32;

/** Packs a combat label in atlas pixels. Each horizontal bucket addresses only glyphs intersecting its interval. */
export const packGlyphBuckets = (
  data: Float32Array,
  slot: number,
  metrics: GuiFontMetrics,
  row: number,
  text: string,
  face = 0
) => {
  const { width, xs } = glyphLayout(metrics, text);
  const base = slot * GLYPH_COLUMNS * 12;
  data.fill(0, base, base + GLYPH_COLUMNS * 12);
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  let count = 0;
  let characterIndex = 0;
  for (const character of text) {
    if (count === GLYPH_COLUMNS) break;
    const pen = xs[characterIndex++] ?? 0;
    const glyph = glyphOf(metrics, character.codePointAt(0) ?? 0);
    if (!glyph?.width || !glyph.height) continue;
    const x = pen + glyph.xOrigin - Math.floor(width / 2);
    const y = metrics.baseline - glyph.yOrigin;
    const bounds = base + (GLYPH_COLUMNS + count) * 4;
    data[bounds] = x;
    data[bounds + 1] = y;
    data[bounds + 2] = glyph.width;
    data[bounds + 3] = glyph.height;
    data[bounds + GLYPH_COLUMNS * 4] = glyph.x;
    data[bounds + GLYPH_COLUMNS * 4 + 1] = row + glyph.y;
    data[bounds + GLYPH_COLUMNS * 4 + 2] = face;
    left = Math.min(left, x);
    right = Math.max(right, x + glyph.width);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + glyph.height);
    count++;
  }
  if (count === 0) return { bottom: 0, left: 0, right: 0, top: 0 };
  for (let index = 0; index < count; index++) {
    const bounds = base + (GLYPH_COLUMNS + index) * 4;
    const x = (data[bounds] ?? 0) - left;
    const first = Math.floor((x * GLYPH_COLUMNS) / (right - left));
    const end = Math.ceil(
      ((x + (data[bounds + 2] ?? 0)) * GLYPH_COLUMNS) / (right - left)
    );
    for (let column = first; column < end; column++) {
      const range = base + column * 4;
      if (!data[range + 1]) data[range] = index;
      data[range + 1] = index + 1;
    }
  }
  return { bottom, left, right, top };
};
