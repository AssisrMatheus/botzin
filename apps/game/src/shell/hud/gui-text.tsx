// Text drawn from the original's bitmap fonts (`.gft`, converted by `tooling/gft-convert`), in the DOM: one masked
// span per glyph, placed as `dglDrawText` does it (T-115, `shell/hud/gui-font-metrics.ts`). Dev only: the sheets come from
// the dev server (INV-ORIGINALS-002), so a production build shows nothing visual and keeps the text for readers.
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  For
} from 'solid-js';

import type { GuiFontMetrics } from './gui-font-metrics.ts';

import { gameFileUrl } from '../../engine/assets/game-files.ts';
import { justifiedOrigin, type Justify, px } from './classic-layout.ts';
import {
  glyphLayout,
  glyphOf,
  parseGuiFontMetrics
} from './gui-font-metrics.ts';

/** A converted font: its metrics and the sheet files' names. */
type LoadedFont = {
  readonly metrics: GuiFontMetrics;
  readonly sheets: readonly string[];
};

/** Fonts already requested, by file stem. */
const FONTS = new Map<string, Promise<LoadedFont | undefined>>();

/** Fetches `<name>.json` from the dev server's GUI font route and reads its sheet list. */
const loadFont = async (name: string) => {
  const response = await fetch(gameFileUrl(`gui-font/${name}.json`));

  if (!response.ok) {
    return undefined;
  }

  const text = await response.text();
  const metrics = parseGuiFontMetrics(text);
  const raw = JSON.parse(text) as { sheets: { file: string }[] };

  return metrics instanceof Error
    ? undefined
    : ({
        metrics,
        sheets: raw.sheets.map(({ file }) => file)
      } satisfies LoadedFont);
};

/**
 * The font for a stem such as `Ozone_24`, as a signal: undefined until it loads (and always outside the dev server). A
 * new stem starts its own request; a request that lands after the stem changed or the owner was disposed is dropped.
 */
export const createGuiFont = (name: Accessor<string>) => {
  const [font, setFont] = createSignal<LoadedFont | undefined>();

  if (import.meta.env.DEV) {
    createEffect(name, (stem) => {
      let cancelled = false;
      const pending = FONTS.get(stem) ?? loadFont(stem).catch(() => undefined);

      FONTS.set(stem, pending);
      void pending.then((loaded) => {
        if (!cancelled) {
          setFont(loaded);
        }
      });

      return () => {
        cancelled = true;
      };
    });
  }

  return font;
};

/** One GUI text control: a font stem, colour and justification inside a rectangle of CSS pixels. */
export type GuiTextProps = {
  readonly color: string;
  readonly font: string;
  readonly height: number;
  readonly justify: Justify;
  readonly left: number;
  readonly testId?: string;
  readonly text: string;
  readonly top: number;
  readonly width: number;
};

/** Draws the string as glyph spans; the plain text stays in the DOM for readers and tests. */
export const GuiText = (props: GuiTextProps) => {
  const font = createGuiFont(() => props.font);
  // The glyphs of the text in the loaded font, placed in the rectangle: made again when the text, the font or the
  // rectangle changes, never on another value of the HUD.
  const glyphs = createMemo(() => {
    const loaded = font();

    if (loaded === undefined) {
      return [];
    }

    const layout = glyphLayout(loaded.metrics, props.text);
    const origin = justifiedOrigin(
      { height: props.height, width: props.width },
      layout.width,
      loaded.metrics.height,
      props.justify
    );

    // eslint-disable-next-line @typescript-eslint/no-misused-spread -- code points are what `glyphLayout` iterates too
    return [...props.text].flatMap((character, index) => {
      const glyph = glyphOf(loaded.metrics, character.codePointAt(0) ?? 0);
      const sheet =
        glyph === undefined ? undefined : loaded.sheets[glyph.sheet];

      return glyph === undefined || sheet === undefined || glyph.width === 0
        ? []
        : [
            {
              glyph,
              left: origin.left + (layout.xs[index] ?? 0) + glyph.xOrigin,
              sheet,
              top: origin.top + loaded.metrics.baseline - glyph.yOrigin
            }
          ];
    });
  });

  return (
    <div
      class="gui-text"
      data-testid={props.testId}
      style={{
        height: px(props.height),
        left: px(props.left),
        top: px(props.top),
        width: px(props.width)
      }}
    >
      <span class="gui-text-plain">{props.text}</span>
      <For each={glyphs()} keyed={false}>
        {(placed) => (
          <span
            aria-hidden="true"
            class="gui-glyph"
            style={{
              'background-color': props.color,
              height: px(placed().glyph.height),
              'image-rendering': 'inherit',
              left: px(placed().left),
              'mask-image': `url(${gameFileUrl(`gui-font/${placed().sheet}`)})`,
              'mask-position': `-${String(placed().glyph.x)}px -${String(placed().glyph.y)}px`,
              top: px(placed().top),
              width: px(placed().glyph.width)
            }}
          />
        )}
      </For>
    </div>
  );
};
