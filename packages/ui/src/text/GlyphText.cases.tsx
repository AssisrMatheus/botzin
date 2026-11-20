// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `GlyphText` (`GlyphText.test.tsx`), and the small made-up font its tests use: three
// glyphs on one 32x16 sheet at a URL that never loads (no original art in tests).
import type { GlyphFont } from './glyph-font.ts';

import { GlyphText } from './GlyphText.tsx';

/** Character code to glyph: `0` is glyph 0, `1` glyph 1, a space glyph 2 (no ink). */
const REMAP = Array.from({ length: 256 }, (_, code) =>
  code === 0x30 ? 0 : code === 0x31 ? 1 : code === 0x20 ? 2 : -1
);

/** A font with a 10-unit cell and its baseline at 8: `0` is 5x8 advancing 6, `1` is 3x8 advancing 4. */
export const FONT: GlyphFont = {
  metrics: {
    baseline: 8,
    chars: [
      {
        height: 8,
        sheet: 0,
        width: 5,
        x: 0,
        xIncrement: 6,
        xOrigin: 0,
        y: 0,
        yOrigin: 8
      },
      {
        height: 8,
        sheet: 0,
        width: 3,
        x: 6,
        xIncrement: 4,
        xOrigin: 1,
        y: 0,
        yOrigin: 8
      },
      {
        height: 0,
        sheet: 0,
        width: 0,
        x: 0,
        xIncrement: 3,
        xOrigin: 0,
        y: 0,
        yOrigin: 0
      }
    ],
    height: 10,
    remap: REMAP
  },
  sheets: [{ height: 16, url: '/fonts/test.png', width: 32 }]
};

export default {
  /** The bitmap font: hidden real text and one glyph span per inked character. */
  glyphs: () => (
    <GlyphText
      font={FONT}
      justify="right"
      rect={[0, 0, 20, 12]}
      role="hud-score"
      text="10"
    />
  ),
  /** No font: the vector text, as `Text` draws it. */
  vector: () => (
    <GlyphText
      justify="center"
      rect={[0, 0, 20, 12]}
      role="hud-score"
      text="10"
    />
  )
};
