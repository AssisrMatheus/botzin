// spec: docs/specs/ui/storybook.md#original-glyphs
// ADR 0043
import { describe, expect, test } from 'bun:test';

import {
  GLYPH_STORIES,
  glyphVerdict,
  ICON_STORIES,
  parseGlyphArgs
} from './glyphs.ts';

describe('the glyph check', () => {
  test('covers the Score, RoundTimer and GlyphText stories', () => {
    expect(GLYPH_STORIES.map((id) => id.split('--')[0])).toEqual([
      'hud-score',
      'hud-roundtimer',
      'blocks-glyphtext'
    ]);
  });

  test('covers the stopwatch, the Score separator and an Inventory weapon', () => {
    expect(ICON_STORIES.map((id) => id.split('--')[0])).toEqual([
      'hud-roundtimer',
      'hud-score',
      'hud-inventory'
    ]);
    expect(
      glyphVerdict('a', 'placeholder icon (data:image/svg...)', 'icons')
    ).toEqual({
      line: 'a: FAIL icons: placeholder icon (data:image/svg...)',
      pass: false
    });
  });

  test('passes only a story whose glyph sheet loaded', () => {
    expect(
      glyphVerdict('a', 'ok http://192.168.18.27:4321/assets/x/glyphs.webp')
    ).toEqual({
      line: 'a: glyphs from http://192.168.18.27:4321/assets/x/glyphs.webp',
      pass: true
    });
    expect(
      glyphVerdict('a', 'vector text: no [data-glyphs] in the story').pass
    ).toBe(false);
    expect(glyphVerdict('a', undefined).pass).toBe(false);
  });

  test('reads --url and --timeout, and refuses anything else', () => {
    expect(parseGlyphArgs([])).toEqual({ timeout: 180, url: undefined });
    expect(
      parseGlyphArgs(['--url', 'http://192.168.18.27:4321/', '--timeout', '60'])
    ).toEqual({ timeout: 60, url: 'http://192.168.18.27:4321' });
    expect(parseGlyphArgs(['--url', 'not a url'])).toHaveProperty('error');
    expect(parseGlyphArgs(['--only', 'x'])).toHaveProperty('error');
  });
});
