// spec: docs/specs/ui/storybook.md#original-glyphs
// A placeholder bitmap font for the `GlyphText` stories (T-422): the ten digits as a plain 3x5 dot pattern drawn two
// units per dot, on one generated sheet (an SVG `data:` URL, white ink on black, the luminance `GlyphText` masks with).
// Never original art: the original's fonts reach a story only from the released assets in the app's `public/assets/`
// (`preview/glyph-fonts.ts`, T-427).
import type { GlyphFont } from '@botzin/ui/text';

/** Each digit's 3x5 pattern, rows top to bottom, one flag per dot. */
const DIGITS: readonly (readonly (readonly boolean[])[])[] = [
  ['111', '101', '101', '101', '111'],
  ['010', '110', '010', '010', '111'],
  ['111', '001', '111', '100', '111'],
  ['111', '001', '011', '001', '111'],
  ['101', '101', '111', '001', '001'],
  ['111', '100', '111', '001', '111'],
  ['111', '100', '111', '101', '111'],
  ['111', '001', '010', '010', '010'],
  ['111', '101', '111', '101', '111'],
  ['111', '101', '111', '001', '111']
].map((rows) =>
  rows.map((row) => [row.startsWith('1'), row[1] === '1', row.endsWith('1')])
);

/** Units per dot. */
const DOT = 2;
/** A glyph's width, in units. */
const GLYPH_WIDTH = 3 * DOT;
/** A glyph's height, in units. */
const GLYPH_HEIGHT = 5 * DOT;
/** The pen advance: the glyph and one dot of space. */
const ADVANCE = GLYPH_WIDTH + DOT;
/** The sheet's width: the ten glyphs side by side. */
const SHEET_WIDTH = DIGITS.length * GLYPH_WIDTH;

/**
 * One SVG rectangle.
 * @param x its left
 * @param y its top
 * @param width its width
 * @param height its height
 * @param fill its colour
 * @returns the element
 */
const rect = (
  x: number,
  y: number,
  width: number,
  height: number,
  fill: string
): string =>
  `<rect x="${String(x)}" y="${String(y)}" width="${String(width)}" height="${String(height)}" fill="${fill}"/>`;

/** The sheet as SVG: black, and one white rectangle per dot. */
const SVG = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="${String(SHEET_WIDTH)}" height="${String(GLYPH_HEIGHT)}">`,
  rect(0, 0, SHEET_WIDTH, GLYPH_HEIGHT, '#000'),
  ...DIGITS.flatMap((rows, digit) =>
    rows.flatMap((row, y) =>
      row.flatMap((dot, x) =>
        dot
          ? [rect(digit * GLYPH_WIDTH + x * DOT, y * DOT, DOT, DOT, '#fff')]
          : []
      )
    )
  ),
  '</svg>'
].join('');

/** The placeholder font: digits only, a 12-unit cell with its baseline at 11. */
export const PLACEHOLDER_GLYPH_FONT: GlyphFont = {
  metrics: {
    baseline: 11,
    chars: DIGITS.map((_, digit) => ({
      height: GLYPH_HEIGHT,
      sheet: 0,
      width: GLYPH_WIDTH,
      x: digit * GLYPH_WIDTH,
      xIncrement: ADVANCE,
      xOrigin: 0,
      y: 0,
      yOrigin: GLYPH_HEIGHT
    })),
    height: 12,
    remap: Array.from({ length: 256 }, (_, code) =>
      code >= 0x30 && code <= 0x39 ? code - 0x30 : -1
    )
  },
  sheets: [
    {
      height: GLYPH_HEIGHT,
      url: `data:image/svg+xml,${encodeURIComponent(SVG)}`,
      width: SHEET_WIDTH
    }
  ]
};
