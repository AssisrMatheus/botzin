// spec: docs/specs/ui/hud.md#digit-glyphs
// ADR 0036
// ADR 0042
// ADR 0043
// The original's bitmap fonts the HUD draws its digits with (T-422, T-424): from the glyph atlas of the `ui/atlases`
// bundle the page reads through its assets base (`ui-bundle.ts`; T-427: the dev server too, from the app's git-ignored
// `public/assets/`), never a dev route. A font that does not arrive leaves the digits vector text, as every label is.
import type { GlyphFont } from '@botzin/ui/text';

import { type Accessor, createSignal, onSettled } from 'solid-js';

import { pageUiBundle } from './ui-bundle.ts';

/** Fonts already requested, by stem: each loads once per page. */
const FONTS = new Map<string, Promise<GlyphFont | undefined>>();

/**
 * One cached font as a signal: undefined at first, then the font once the bundle's glyph atlas arrived.
 * A load that lands after the owner was disposed is dropped.
 * @param stem the cached font's stem (`SCORE_DIGIT_FONT`, `ROUND_TIMER_DIGIT_FONT`)
 * @returns the font
 */
export const createGlyphFont = (
  stem: string
): Accessor<GlyphFont | undefined> => {
  const [font, setFont] = createSignal<GlyphFont | undefined>();

  if (stem !== '') {
    onSettled(() => {
      let cancelled = false;
      const pending =
        FONTS.get(stem) ??
        pageUiBundle().then((bundle) => bundle?.glyphs.get(stem));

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
