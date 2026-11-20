// spec: docs/specs/ui/hud.md#digit-glyphs
// ADR 0036
// The original's bitmap fonts the HUD draws its digits with in development (T-422, restoring T-115's mechanism): the
// dev server serves the fonts `tooling/gft-convert` wrote under `work/converted/client/ui/cache` at
// `/__dev/gui-font/<stem>.json` and its sheets (`astro.config.mjs` `GUI_FONT_URL`; original art, never in a build,
// INV-ORIGINALS-002). A build has no route and loads nothing: the digits stay vector text, as every label does.
import { type GlyphFont, parseGlyphFont } from '@botzin/ui/text';
import { type Accessor, createSignal, onSettled } from 'solid-js';

/** The dev server's GUI font route. */
const DEV_ROUTE = '/__dev/gui-font/';

/** Fonts already requested, by stem: each loads once per page. */
const FONTS = new Map<string, Promise<GlyphFont | undefined>>();

/**
 * Loads one font from the dev route.
 * @param stem the cached font's stem, `Ozone_24`
 * @returns the font, or undefined when the route has none
 */
const loadDevFont = async (stem: string): Promise<GlyphFont | undefined> => {
  const response = await fetch(`${DEV_ROUTE}${stem}.json`);
  if (!response.ok) return undefined;
  const font = parseGlyphFont(await response.text(), DEV_ROUTE);
  return font instanceof Error ? undefined : font;
};

/**
 * One cached font as a signal: undefined at first and always in a build, then the font once the dev route served it.
 * A load that lands after the owner was disposed is dropped.
 * @param stem the cached font's stem (`SCORE_DIGIT_FONT`, `ROUND_TIMER_DIGIT_FONT`)
 * @returns the font
 */
export const createGlyphFont = (
  stem: string
): Accessor<GlyphFont | undefined> => {
  const [font, setFont] = createSignal<GlyphFont | undefined>();

  if (import.meta.env.DEV && stem !== '') {
    onSettled(() => {
      let cancelled = false;
      const pending =
        FONTS.get(stem) ?? loadDevFont(stem).catch(() => undefined);

      FONTS.set(stem, pending);
      void pending.then((loaded) => {
        if (!cancelled) setFont(loaded);
      });

      return () => {
        cancelled = true;
      };
    });
  }

  return font;
};
