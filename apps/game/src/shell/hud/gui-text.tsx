// Text drawn from the original's bitmap fonts (`.gft`, converted by `tooling/gft-convert`), in the DOM: one masked
// span per glyph, placed as `dglDrawText` does it (T-115, `renderer/gui-font.ts`). Dev only: the sheets come from
// the dev server (INV-ORIGINALS-002), so a production build shows nothing visual and keeps the text for readers.
import { memo, useEffect, useState } from 'react';

import type { GuiFontMetrics } from '../../renderer/gui-font.ts';

import {
  glyphLayout,
  glyphOf,
  parseGuiFontMetrics
} from '../../renderer/gui-font.ts';
import { justifiedOrigin, type Justify } from './classic-layout.ts';

/** A converted font: its metrics and the sheet files' names. */
type LoadedFont = {
  readonly metrics: GuiFontMetrics;
  readonly sheets: readonly string[];
};

/** Fonts already requested, by file stem. */
const FONTS = new Map<string, Promise<LoadedFont | undefined>>();

/** Fetches `<name>.json` from the dev server's GUI font route and reads its sheet list. */
const loadFont = async (name: string) => {
  const response = await fetch(`/__dev/gui-font/${name}.json`);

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

/** The font for a stem such as `Ozone_24`, or undefined until it loads (and always outside the dev server). */
export const useGuiFont = (name: string) => {
  const [font, setFont] = useState<LoadedFont | undefined>();

  useEffect(() => {
    if (!import.meta.env.DEV) {
      return;
    }
    let cancelled = false;
    const pending = FONTS.get(name) ?? loadFont(name).catch(() => undefined);

    FONTS.set(name, pending);
    void pending.then((loaded) => {
      if (!cancelled) {
        setFont(loaded);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [name]);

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
const GuiTextView = (props: GuiTextProps) => {
  const font = useGuiFont(props.font);
  const layout =
    font === undefined ? undefined : glyphLayout(font.metrics, props.text);
  const origin =
    font === undefined || layout === undefined
      ? { left: 0, top: 0 }
      : justifiedOrigin(
          props,
          layout.width,
          font.metrics.height,
          props.justify
        );
  const glyphs =
    font === undefined || layout === undefined
      ? []
      : // eslint-disable-next-line @typescript-eslint/no-misused-spread -- code points are what `glyphLayout` iterates too
        [...props.text].flatMap((character, index) => {
          const glyph = glyphOf(font.metrics, character.codePointAt(0) ?? 0);
          const sheet =
            glyph === undefined ? undefined : font.sheets[glyph.sheet];

          return glyph === undefined || sheet === undefined || glyph.width === 0
            ? []
            : [
                {
                  glyph,
                  key: index,
                  left: (layout.xs[index] ?? 0) + glyph.xOrigin,
                  sheet,
                  top: font.metrics.baseline - glyph.yOrigin
                }
              ];
        });

  return (
    <div
      className="gui-text"
      data-testid={props.testId}
      style={{
        height: props.height,
        left: props.left,
        top: props.top,
        width: props.width
      }}
    >
      <span className="gui-text-plain">{props.text}</span>
      {glyphs.map(({ glyph, key, left, sheet, top }) => (
        <span
          aria-hidden="true"
          className="gui-glyph"
          key={key}
          style={{
            backgroundColor: props.color,
            height: glyph.height,
            imageRendering: 'inherit',
            left: origin.left + left,
            maskImage: `url(/__dev/gui-font/${sheet})`,
            maskPosition: `-${String(glyph.x)}px -${String(glyph.y)}px`,
            top: origin.top + top,
            width: glyph.width
          }}
        />
      ))}
    </div>
  );
};

/**
 * The control, skipped while its props are equal (all primitives): the Classic HUD re-renders every tick, and only
 * the clock, the angles and the counters change (T-158).
 */
export const GuiText = memo(GuiTextView);
