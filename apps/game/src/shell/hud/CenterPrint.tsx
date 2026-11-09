// The two print dialogs of `playGui` (`centerPrintDlg`, `bottomPrintDlg`, `script:base/client/ui/playGui.gui:59-116`),
// drawn in Impact Bold Italic 80 (`CenterPrintTextProfile`, `customProfiles.cs:82-86`), the `.fnf` bitmap font whose
// sheets carry their own yellow-to-orange colour (white modulation, `fontColor 255 255 255`). Dev only, like the other
// original fonts (INV-ORIGINALS-002): production keeps the text for readers and draws no glyphs.
import { memo, useEffect, useState } from 'react';

import { glyphLayout, glyphOf } from '../../renderer/gui-font.ts';
import { lineOrigin, type Print, printRect } from './center-print.ts';
import { type FnfFont, fnfSheetName, parseFnf } from './fnf-font.ts';

/** The font file's stem (`customProfiles.cs:83`, `fontType = "Impact Bold Italic_80.fnf"`). */
const FONT = 'Impact_Bold_Italic_80';

/** The font, requested once. */
let loading: Promise<FnfFont | undefined> | undefined;

/** Fetches and parses the `.fnf` from the dev server. */
const loadFont = async () => {
  const response = await fetch(`/__dev/gui-font/${FONT}.fnf`);

  if (!response.ok) {
    return undefined;
  }
  const font = parseFnf(await response.text());

  return font instanceof Error ? undefined : font;
};

/** The loaded font, or undefined until it loads (and always outside the dev server). */
const usePrintFont = () => {
  const [font, setFont] = useState<FnfFont | undefined>();

  useEffect(() => {
    if (!import.meta.env.DEV) {
      return;
    }
    let cancelled = false;

    loading ??= loadFont().catch(() => undefined);
    void loading.then((loaded) => {
      if (!cancelled) {
        setFont(loaded);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  return font;
};

/** One dialog: a rectangle holding the message's lines, each centred in the text control (`<just:center>`). */
const Dialog = ({
  box,
  font,
  kind,
  print
}: {
  readonly box: { readonly height: number; readonly width: number };
  readonly font: FnfFont | undefined;
  readonly kind: 'bottom' | 'center';
  readonly print: Print;
}) => {
  const rect = printRect(kind, print.lines, box);
  const lines = print.text.split('\n');

  return (
    <div
      data-testid={`hud-${kind}-print`}
      style={{ ...rect, position: 'absolute' }}
    >
      <span
        data-testid={`hud-${kind}-print-text`}
        style={{
          clipPath: 'inset(50%)',
          height: 1,
          overflow: 'hidden',
          position: 'absolute',
          whiteSpace: 'pre',
          width: 1
        }}
      >
        {print.text}
      </span>
      {font === undefined
        ? null
        : lines.map((line, row) => {
            const { xs } = glyphLayout(font.metrics, line);
            // `GuiMLTextCtrl::splitAtomListEmit`: `mCurX += (width - totalWidth) >> 1`, `totalWidth` precise.
            const origin = lineOrigin(font.metrics, line);

            // eslint-disable-next-line @typescript-eslint/no-misused-spread -- code points are what `glyphLayout` iterates too
            return [...line].map((character, index) => {
              const glyph = glyphOf(
                font.metrics,
                character.codePointAt(0) ?? 0
              );

              return glyph === undefined || glyph.width === 0 ? null : (
                <span
                  aria-hidden="true"
                  key={`${String(row)}-${String(index)}`}
                  style={{
                    backgroundImage: `url(/__dev/gui-font/${fnfSheetName(font.face, glyph.sheet)})`,
                    backgroundPosition: `-${String(glyph.x)}px -${String(glyph.y)}px`,
                    height: glyph.height,
                    imageRendering: 'pixelated',
                    left: origin + (xs[index] ?? 0) + glyph.xOrigin,
                    position: 'absolute',
                    // Each line is `font height` tall (`emitNewLine`: `l->height = baseLine + descent`).
                    top: row * font.metrics.height,
                    width: glyph.width
                  }}
                />
              );
            });
          })}
    </div>
  );
};

/** Props: the box in CSS pixels and the two dialogs' current messages, `null` when hidden. */
export type CenterPrintProps = {
  readonly bottom: null | Print;
  readonly box: { readonly height: number; readonly width: number };
  readonly center: null | Print;
};

/** The two dialogs, the center one first as `playGui.gui` lists them (later controls draw over). */
export const CenterPrint = memo(({ bottom, box, center }: CenterPrintProps) => {
  const font = usePrintFont();

  // Laid out at the box's own size, fonts unscaled (ADR 0018 owner answer 2). The original shows both dialogs 1.28 times
  // larger in a 1024x768 window (`docs/research/play-gui.md`, T-171); scaling them (tried, `work/t-171/`) covers the bot
  // in the T-130 fire pose frames and breaks Classic rows 3 and 4, so it waits for an owner decision on the whole HUD.
  return (
    <>
      {center === null ? null : (
        <Dialog box={box} font={font} kind="center" print={center} />
      )}
      {bottom === null ? null : (
        <Dialog box={box} font={font} kind="bottom" print={bottom} />
      )}
    </>
  );
});
