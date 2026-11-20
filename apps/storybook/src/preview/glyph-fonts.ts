// spec: docs/specs/ui/storybook.md#original-glyphs
// ADR 0042
// ADR 0043
// T-422, T-424, T-427: the original's bitmap fonts for the stories that draw HUD digits from them (`Score`,
// `RoundTimer`, `GlyphText`), by default: the `glyphs` global starts at `original`. The fonts come from the glyph atlas
// of the `ui/atlases` bundle, read through the assets index and the bundle's manifest as a production page reads them,
// from the base `assets-base.ts` builds (the app's git-ignored `public/assets/`, filled by `asset-pack push`, unless
// `PUBLIC_BOTZIN_ASSETS_BASE` names another), through `ui-bundle.ts`. A host without the folder, or a base that points
// nowhere, draws vector text; the `vector` global draws it too.
import type { GlyphFont } from '@botzin/ui/text';

import { loadStoryUiBundle } from './ui-bundle.ts';

/**
 * Whether the `glyphs` global asks for the original's fonts.
 * @param value the global
 * @returns true for `original`
 */
export const wantsOriginalGlyphs = (value: unknown): boolean =>
  value === 'original';

/**
 * Loads one font from the glyph atlas and decodes its sheet, so the first paint already masks with it.
 * @param stem the cached font's stem, `Ozone_24`
 * @returns the font, or undefined when the server has none
 */
export const loadOriginalGlyphFont = async (
  stem: string
): Promise<GlyphFont | undefined> => {
  const font = (await loadStoryUiBundle()).glyphs?.get(stem);
  if (font === undefined) return undefined;
  await Promise.all(
    font.sheets.map(async (sheet) => {
      const image = new Image();
      image.src = sheet.url;
      await image.decode();
    })
  );
  return font;
};

/**
 * A story loader that hands the story `digitFont` when the `glyphs` global is `original`.
 * @param stem the cached font's stem the component names (`SCORE_DIGIT_FONT`, `ROUND_TIMER_DIGIT_FONT`)
 * @returns the loader
 */
export const digitFontLoader =
  (stem: string) =>
  async (context: {
    readonly globals: Readonly<Record<string, unknown>>;
  }): Promise<{ readonly digitFont: GlyphFont | undefined }> => ({
    digitFont: wantsOriginalGlyphs(context.globals.glyphs)
      ? await loadOriginalGlyphFont(stem)
      : undefined
  });

/**
 * The font `digitFontLoader` handed the story, read from Storybook's untyped `loaded`.
 * @param loaded the story context's `loaded`
 * @returns the font, or undefined
 */
export const loadedDigitFont = (loaded: unknown): GlyphFont | undefined =>
  typeof loaded === 'object' &&
  loaded !== null &&
  'digitFont' in loaded &&
  typeof loaded.digitFont === 'object' &&
  loaded.digitFont !== null
    ? (loaded.digitFont as GlyphFont)
    : undefined;
