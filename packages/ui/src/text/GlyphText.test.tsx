// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/components.md#glyph-text
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { renderGame } from '../test-support.tsx';
import {
  justifiedOrigin,
  parseGlyphAtlas,
  parseGlyphFont,
  placeGlyphs
} from './glyph-font.ts';
import { FONT } from './GlyphText.cases.tsx';
import { GlyphText } from './GlyphText.tsx';
import { Text } from './Text.tsx';

describe('GlyphText', () => {
  test('without a font it is the vector text, the same element Text draws', () => {
    renderGame(() => (
      <>
        <GlyphText
          data-testid="glyph"
          justify="center"
          rect={[0, 0, 20, 12]}
          role="hud-score"
          text="10"
        />
        <Text data-testid="text" role="hud-score">
          10
        </Text>
      </>
    ));
    const glyph = screen.getByTestId('glyph');
    expect(glyph.outerHTML.replace('data-testid="glyph"', '')).toBe(
      screen.getByTestId('text').outerHTML.replace('data-testid="text"', '')
    );
    expect(glyph).not.toHaveAttribute('data-glyphs');
  });

  test('with a font the real text stays for readers and each inked glyph is a hidden span in layer units', async () => {
    const view = renderGame(() => (
      <GlyphText
        data-testid="glyph"
        font={FONT}
        justify="right"
        rect={[0, 0, 20, 12]}
        role="hud-score"
        text="1 0"
      />
    ));
    const element = screen.getByTestId('glyph');
    expect(element).toHaveAttribute('data-glyphs', '');
    expect(element).toHaveTextContent('1 0');
    const spans = [
      ...element.querySelectorAll('[aria-hidden="true"]')
    ] as HTMLElement[];
    // `1 0` is 4 + 3 + 6 = 13 wide, right-justified in 20: from 7; the space has no ink. `1` draws 1 unit right.
    expect(
      spans.map((span) => [span.style.left, span.style.top, span.style.width])
    ).toEqual([
      [
        'calc(8 * var(--game-space-unit))',
        'calc(1 * var(--game-space-unit))',
        'calc(3 * var(--game-space-unit))'
      ],
      [
        'calc(14 * var(--game-space-unit))',
        'calc(1 * var(--game-space-unit))',
        'calc(5 * var(--game-space-unit))'
      ]
    ]);
    expect(spans[0]?.style.getPropertyValue('mask-position')).toBe(
      'calc(-6 * var(--game-space-unit)) calc(0 * var(--game-space-unit))'
    );
    expect(spans[0]?.style.getPropertyValue('mask-size')).toBe(
      'calc(32 * var(--game-space-unit)) calc(16 * var(--game-space-unit))'
    );
    await checkAccessibility(view.container);
  });

  test('placement follows GuiTextCtrl: centred with the remainder dropped, vertically too', () => {
    expect(
      justifiedOrigin({ height: 28, width: 53 }, 14, 24, 'center')
    ).toEqual({ left: 19, top: 2 });
    expect(justifiedOrigin({ height: 38, width: 48 }, 40, 38, 'right')).toEqual(
      { left: 8, top: 0 }
    );
    expect(justifiedOrigin({ height: 8, width: 20 }, 6, 10, 'left')).toEqual({
      left: 0,
      top: 0
    });
    expect(
      placeGlyphs(FONT, '0', { height: 12, width: 20 }, 'center').map(
        ({ left, top }) => [left, top]
      )
    ).toEqual([[7, 1]]);
  });

  test('a font JSON resolves its sheets against the folder it is served from', () => {
    const json = JSON.stringify({
      baseline: 8,
      chars: [[0, 0, 0, 5, 8, 0, 8, 6]],
      height: 10,
      remap: [0],
      sheets: [{ file: 'Test_10.png', height: 16, width: 32 }]
    });
    const font = parseGlyphFont(json, '/__dev/gui-font/');
    expect(font instanceof Error ? font.message : font.sheets).toEqual([
      { height: 16, url: '/__dev/gui-font/Test_10.png', width: 32 }
    ]);
    expect(parseGlyphFont('{"height":1}', '/')).toBeInstanceOf(Error);
  });

  // spec: docs/specs/ui/components.md#glyph-text
  // ADR 0042
  test('the glyph atlas gives each font its metrics with the atlas as its one sheet', () => {
    /**
     * One font record of the atlas.
     * @param height the cell height
     * @returns the record
     */
    const record = (height: number) => ({
      baseline: height - 2,
      chars: [[0, 12, 0, 5, 8, 0, 8, 6]],
      height,
      remap: [0],
      sheets: [{ file: 'glyphs.webp', height: 64, width: 128 }]
    });
    const json = JSON.stringify({
      fonts: { Test_10: record(10), Test_20: record(20) },
      size: [128, 64],
      version: 1
    });
    const base = '/assets/2026-11-20-8.17.45/ui/atlases/client/ui/atlas/';
    const fonts = parseGlyphAtlas(json, base);
    if (fonts instanceof Error) throw fonts;
    expect([...fonts.keys()]).toEqual(['Test_10', 'Test_20']);
    expect(fonts.get('Test_20')?.metrics.height).toBe(20);
    expect(fonts.get('Test_10')?.sheets).toEqual([
      { height: 64, url: `${base}glyphs.webp`, width: 128 }
    ]);
    expect(fonts.get('Test_10')?.metrics.chars[0]?.x).toBe(12);
    expect(parseGlyphAtlas('{"size":[1,1]}', base)).toBeInstanceOf(Error);
    expect(
      parseGlyphAtlas('{"fonts":{"Bad_1":{"height":1}}}', base)
    ).toBeInstanceOf(Error);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('GlyphText.cases.tsx', import.meta.url)
      )
    ).toEqual(['glyphs', 'vector']);
  });
});
