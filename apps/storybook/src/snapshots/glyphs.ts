// spec: docs/specs/ui/storybook.md#original-glyphs
// ADR 0043
// The glyph check's pure part (T-427): which stories must draw the original's glyphs and icons by default, the page
// expressions that tell, and its command line. `glyph-check.ts` does the I/O. The check fails when a story draws
// vector text or a placeholder icon (an empty `public/assets/`, a base that points nowhere) or a sheet does not load.

/**
 * The stories that draw HUD digits from the original's fonts by default (`Score`, `RoundTimer`, `GlyphText`), opened
 * with no globals so the default is what is checked.
 */
export const GLYPH_STORIES = [
  'hud-score--totals',
  'hud-roundtimer--fifteen',
  'blocks-glyphtext--original-font'
] as const;

/**
 * The page expression: `ok <sheet URL>` when the story's text is glyphs whose sheet loads, else why not. A promise, so
 * the page awaits the sheet's fetch.
 */
export const GLYPH_EXPRESSION = `(async () => {
  const text = document.querySelector('[data-story-frame] [data-glyphs]');
  if (!text) return 'vector text: no [data-glyphs] in the story';
  const masks = [...text.querySelectorAll('span')].map((span) => span.style.maskImage || span.style.webkitMaskImage || '');
  const mask = masks.find((value) => value.startsWith('url('));
  if (!mask) return 'no glyph mask in the story';
  const url = new URL(mask.replace(/^url\\(["']?/, '').replace(/["']?\\)$/, ''), location.href).href;
  const response = await fetch(url).catch(() => undefined);
  if (!response || !response.ok) return 'glyph sheet ' + url + ' answered ' + (response ? response.status : 'nothing');
  return 'ok ' + url;
})()`;

/**
 * The stories whose icons must come from the `ui/atlases` bundle by default, never the generated placeholders: the
 * RoundTimer's stopwatch, the Score's separator, an Inventory weapon picture.
 */
export const ICON_STORIES = [
  'hud-roundtimer--fifteen',
  'hud-score--totals',
  'hud-inventory--match-start'
] as const;

/**
 * The page expression: `ok <atlas URL>` when every atlas icon in the story is drawn from an image under the assets base
 * (never a generated `data:` placeholder) that loads, else why not.
 */
export const ICON_EXPRESSION = `(async () => {
  const icons = [...document.querySelectorAll('[data-story-frame] span')]
    .map((span) => span.style.backgroundImage || '')
    .filter((value) => value.startsWith('url('));
  if (icons.length === 0) return 'no atlas icon in the story';
  const urls = [...new Set(icons.map((value) => value.replace(/^url\\(["']?/, '').replace(/["']?\\)$/, '')))];
  const placeholder = urls.find((url) => url.startsWith('data:'));
  if (placeholder) return 'placeholder icon (' + placeholder.slice(0, 30) + '...)';
  for (const raw of urls) {
    const url = new URL(raw, location.href).href;
    if (!url.includes('/ui/atlases/')) return 'icon not from the ui/atlases bundle: ' + url;
    const response = await fetch(url).catch(() => undefined);
    if (!response || !response.ok) return 'atlas ' + url + ' answered ' + (response ? response.status : 'nothing');
  }
  return 'ok ' + new URL(urls[0], location.href).href;
})()`;

/** What the check was asked to do. */
export type GlyphCheckCommand = {
  /** Hard limit of the whole run, in seconds. */
  readonly timeout: number;
  /** A running Storybook's origin (`storybook dev`, a LAN address), or undefined to serve the built one. */
  readonly url: string | undefined;
};

/** Usage text. */
export const GLYPH_USAGE = `Usage:
  bun src/snapshots/glyph-check.ts [--url <storybook origin>] [--timeout <s>]

Opens ${GLYPH_STORIES.join(', ')} (glyphs) and ${ICON_STORIES.join(', ')} (icons) with the default globals in the
built Storybook (dist/, served on loopback) or the Storybook at --url, and checks each draws the original's glyphs or
icons from the ui/atlases bundle, from a sheet that loads.`;

/**
 * Reads the command line.
 * @param argv the arguments after the script
 * @returns the command, or an error message
 */
export const parseGlyphArgs = (
  argv: readonly string[]
): GlyphCheckCommand | { readonly error: string } => {
  let url: string | undefined;
  let timeout = 180;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = argv[index + 1];
    index += 1;
    if (arg === '--url' && value !== undefined && URL.canParse(value)) {
      url = value.replace(/\/+$/u, '');
    } else if (arg === '--timeout' && Number(value) > 0) {
      timeout = Number(value);
    } else {
      return { error: `bad argument ${String(arg)}` };
    }
  }
  return { timeout, url };
};

/**
 * One story's verdict line.
 * @param storyId the story
 * @param result the page expression's result
 * @returns whether it passed and its line
 */
export const glyphVerdict = (
  storyId: string,
  result: unknown,
  what = 'glyphs'
): { readonly line: string; readonly pass: boolean } => {
  const text =
    typeof result === 'string' ? result : `no result (${String(result)})`;
  const pass = text.startsWith('ok ');
  return {
    line: `${storyId}: ${pass ? `${what} from ${text.slice(3)}` : `FAIL ${what}: ${text}`}`,
    pass
  };
};
