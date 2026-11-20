// spec: docs/specs/ui/storybook.md#original-glyphs
// T-422: the original's bitmap fonts for the stories that draw HUD digits from them (`Score`, `RoundTimer`), only when
// the `glyphs` global is `original` and the server serves this host's converted fonts at `/__dev/gui-font/` (the
// parity runner's `--original-glyphs`, from `work/converted/client/ui/cache`, git-ignored). Never in `dist/`: a
// committed story, a host without the originals and the snapshot baselines all draw vector text.
import { type GlyphFont, parseGlyphFont } from '@botzin/ui/text';

/** Where the runner serves the converted fonts (`plan.ts` `GLYPH_ROUTE`, the game's dev route). */
const ROUTE = '/__dev/gui-font/';

/**
 * Whether the `glyphs` global asks for the original's fonts.
 * @param value the global
 * @returns true for `original`
 */
export const wantsOriginalGlyphs = (value: unknown): boolean =>
  value === 'original';

/**
 * Loads one converted font and decodes its sheets, so the first paint already masks with them.
 * @param stem the cached font's stem, `Ozone_24`
 * @returns the font, or undefined when the server has none
 */
export const loadOriginalGlyphFont = async (
  stem: string
): Promise<GlyphFont | undefined> => {
  const response = await fetch(`${ROUTE}${stem}.json`).catch(() => undefined);
  if (response?.ok !== true) return undefined;
  const font = parseGlyphFont(await response.text(), ROUTE);
  if (font instanceof Error) return undefined;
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
