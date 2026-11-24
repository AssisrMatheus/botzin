// The two print dialogs of `playGui` (`centerPrintDlg`, `bottomPrintDlg`, `script:base/client/ui/playGui.gui:59-116`),
// drawn in Impact Bold Italic 80 (`CenterPrintTextProfile`, `customProfiles.cs:82-86`), the `.fnf` bitmap font whose
// sheets carry their own yellow-to-orange colour (white modulation, `fontColor 255 255 255`). Dev only, like the other
// original fonts (INV-ORIGINALS-002): production keeps the text for readers and draws no glyphs.
import { createMemo, createSignal, For, Show } from 'solid-js';

import { gameFileUrl } from '../../engine/assets/game-files.ts';
import { lineOrigin, type Print, printRect } from './center-print.ts';
import { placeStyle, px } from './classic-layout.ts';
import { type FnfFont, fnfSheetName, parseFnf } from './fnf-font.ts';
import { glyphLayout, glyphOf } from './gui-font-metrics.ts';

/** The font file's stem (`customProfiles.cs:83`, `fontType = "Impact Bold Italic_80.fnf"`). */
const FONT = 'Impact_Bold_Italic_80';

/** The font, requested once. */
let loading: Promise<FnfFont | undefined> | undefined;

/** Fetches and parses the `.fnf` from the dev server. */
const loadFont = async () => {
  const response = await fetch(gameFileUrl(`gui-font/${FONT}.fnf`));

  if (!response.ok) {
    return undefined;
  }
  const font = parseFnf(await response.text());

  return font instanceof Error ? undefined : font;
};

/** The loaded font as a signal: undefined until it loads (and always outside the dev server). */
const createPrintFont = () => {
  const [font, setFont] = createSignal<FnfFont | undefined>();

  if (import.meta.env.DEV) {
    loading ??= loadFont().catch(() => undefined);
    void loading.then((loaded) => {
      // A write after the HUD is gone changes a signal nothing reads any more.
      setFont(loaded);
    });
  }

  return font;
};

/** One dialog: a rectangle holding the message's lines, each centred in the text control (`<just:center>`). */
const Dialog = (props: {
  readonly box: { readonly height: number; readonly width: number };
  readonly font: FnfFont | undefined;
  readonly kind: 'bottom' | 'center';
  readonly print: Print;
}) => {
  // Every glyph of every line, placed: made again when the message, the box or the font changes.
  const glyphs = createMemo(() => {
    const { font } = props;

    if (font === undefined) {
      return [];
    }

    return props.print.text.split('\n').flatMap((line, row) => {
      const { xs } = glyphLayout(font.metrics, line);
      // `GuiMLTextCtrl::splitAtomListEmit`: `mCurX += (width - totalWidth) >> 1`, `totalWidth` precise.
      const origin = lineOrigin(font.metrics, line);

      // eslint-disable-next-line @typescript-eslint/no-misused-spread -- code points are what `glyphLayout` iterates too
      return [...line].flatMap((character, index) => {
        const glyph = glyphOf(font.metrics, character.codePointAt(0) ?? 0);

        return glyph === undefined || glyph.width === 0
          ? []
          : [
              {
                glyph,
                left: origin + (xs[index] ?? 0) + glyph.xOrigin,
                sheet: fnfSheetName(font.face, glyph.sheet),
                // Each line is `font height` tall (`emitNewLine`: `l->height = baseLine + descent`).
                top: row * font.metrics.height
              }
            ];
      });
    });
  });

  return (
    <div
      data-testid={`hud-${props.kind}-print`}
      style={{
        ...placeStyle(printRect(props.kind, props.print.lines, props.box)),
        position: 'absolute'
      }}
    >
      <span
        data-testid={`hud-${props.kind}-print-text`}
        style={{
          'clip-path': 'inset(50%)',
          height: px(1),
          overflow: 'hidden',
          position: 'absolute',
          'white-space': 'pre',
          width: px(1)
        }}
      >
        {props.print.text}
      </span>
      <For each={glyphs()} keyed={false}>
        {(placed) => (
          <span
            aria-hidden="true"
            style={{
              'background-image': `url(${gameFileUrl(`gui-font/${placed().sheet}`)})`,
              'background-position': `-${String(placed().glyph.x)}px -${String(placed().glyph.y)}px`,
              height: px(placed().glyph.height),
              'image-rendering': 'inherit',
              left: px(placed().left),
              position: 'absolute',
              top: px(placed().top),
              width: px(placed().glyph.width)
            }}
          />
        )}
      </For>
    </div>
  );
};

/** Props: the box in CSS pixels and the two dialogs' current messages, `null` when hidden. */
export type CenterPrintProps = {
  readonly bottom: null | Print;
  readonly box: { readonly height: number; readonly width: number };
  readonly center: null | Print;
};

/** One dialog while it has a message. */
const ShownDialog = (props: {
  readonly box: CenterPrintProps['box'];
  readonly font: FnfFont | undefined;
  readonly kind: 'bottom' | 'center';
  readonly print: null | Print;
}) => (
  <Show when={props.print}>
    {(print) => (
      <Dialog
        box={props.box}
        font={props.font}
        kind={props.kind}
        print={print()}
      />
    )}
  </Show>
);

/** The two dialogs, the center one first as `playGui.gui` lists them (later controls draw over). */
export const CenterPrint = (props: CenterPrintProps) => {
  const font = createPrintFont();

  // Laid out in the authored 800x600 frame, which the HUD scales to the screen like the original's window (ADR 0023);
  // the glyphs inherit the frame's image filter (smooth when scaled).
  return (
    <>
      <ShownDialog
        box={props.box}
        font={font()}
        kind="center"
        print={props.center}
      />
      <ShownDialog
        box={props.box}
        font={font()}
        kind="bottom"
        print={props.bottom}
      />
    </>
  );
};
