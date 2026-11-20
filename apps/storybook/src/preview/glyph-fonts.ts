// spec: docs/specs/ui/storybook.md#original-glyphs
// ADR 0042
// T-422, T-424: the original's bitmap fonts for the stories that draw HUD digits from them (`Score`, `RoundTimer`), only
// when the `glyphs` global is `original` and the server serves a released assets version at `/assets/release/` (the
// parity runner's `--original-glyphs`, from `work/cdn/assets`, git-ignored). The fonts come from the glyph atlas of the
// version's `ui/atlases` bundle, read through its index and manifest as a production page reads it, never a
// development route. Never in `dist/`: a committed story, a host without a release and the snapshot baselines all draw
// vector text.
import { type GlyphFont, parseGlyphAtlas } from '@botzin/ui/text';

/** Where the runner serves the release (`plan.ts` `RELEASE_ROUTE`). */
const ROUTE = '/assets/release/';

/** The bundle and the glyph atlas in it (`tooling/asset-pack/src/bundles.rs`, `glyph_atlas.rs`). */
const BUNDLE = 'ui/atlases';
const ATLAS_DIR = 'client/ui/atlas/';

/** The page's one read of the glyph atlas. */
let atlas: Promise<ReadonlyMap<string, GlyphFont> | undefined> | undefined;

/**
 * Whether the `glyphs` global asks for the original's fonts.
 * @param value the global
 * @returns true for `original`
 */
export const wantsOriginalGlyphs = (value: unknown): boolean =>
  value === 'original';

/**
 * Fetches JSON, or undefined for a failed response.
 * @param url the file
 * @returns the parsed value
 */
const fetchJson = async (url: string): Promise<unknown> => {
  const response = await fetch(url).catch(() => undefined);
  return response?.ok === true ? response.json() : undefined;
};

/**
 * Reads the glyph atlas through the release's index and the bundle's manifest.
 * @returns the fonts by stem, or undefined when the server has no release with the atlas
 */
const loadGlyphAtlas = async (): Promise<
  ReadonlyMap<string, GlyphFont> | undefined
> => {
  const index = await fetchJson(`${ROUTE}index.json`);
  const relative =
    typeof index === 'object' && index !== null && 'bundles' in index
      ? (index.bundles as Readonly<Record<string, unknown>>)[BUNDLE]
      : undefined;
  if (typeof relative !== 'string') return undefined;
  const manifestUrl = new URL(relative, new URL(ROUTE, location.href)).href;
  const manifest = await fetchJson(manifestUrl);
  const files =
    typeof manifest === 'object' && manifest !== null && 'files' in manifest
      ? (manifest.files as Readonly<Record<string, unknown>>)
      : {};
  if (files[`${ATLAS_DIR}glyphs.json`] === undefined) return undefined;
  const response = await fetch(
    new URL(`${ATLAS_DIR}glyphs.json`, manifestUrl).href
  ).catch(() => undefined);
  if (response?.ok !== true) return undefined;
  const fonts = parseGlyphAtlas(
    await response.text(),
    new URL(ATLAS_DIR, manifestUrl).href
  );
  return fonts instanceof Error ? undefined : fonts;
};

/**
 * Loads one font from the glyph atlas and decodes its sheet, so the first paint already masks with it.
 * @param stem the cached font's stem, `Ozone_24`
 * @returns the font, or undefined when the server has none
 */
export const loadOriginalGlyphFont = async (
  stem: string
): Promise<GlyphFont | undefined> => {
  atlas ??= loadGlyphAtlas().catch(() => undefined);
  const font = (await atlas)?.get(stem);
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
