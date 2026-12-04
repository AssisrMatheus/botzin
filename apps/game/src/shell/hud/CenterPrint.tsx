// The two print dialogs of `playGui` (`centerPrintDlg`, `bottomPrintDlg`, `script:base/client/ui/playGui.gui:59-116`),
// drawn in Impact Bold Italic 80 (`CenterPrintTextProfile`, `customProfiles.cs:82-86`), the `.fnf` bitmap font whose
// sheets carry their own yellow-to-orange colour (white modulation, `fontColor 255 255 255`). The font comes from the
// build's game files, as the other HUD fonts do (`gui-text.tsx`), so released builds draw the glyphs too.
// spec: docs/specs/game/shell.md#the-match-hud
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  untrack
} from 'solid-js';

import { gameFileUrl } from '../../engine/assets/game-files.ts';
import { readTextureQuality } from '../../engine/player-graphics.ts';
import { lineOrigin, type Print, printRect } from './center-print.ts';
import { placeStyle, px } from './classic-layout.ts';
import { type FnfFont, fnfSheetName, parseFnf } from './fnf-font.ts';
import { glyphLayout, glyphOf } from './gui-font-metrics.ts';
import { createTextureQuality } from './texture-quality.ts';

/** The font file's stem (`customProfiles.cs:83`, `fontType = "Impact Bold Italic_80.fnf"`). */
const FONT = 'Impact_Bold_Italic_80';

/** The font, requested once. */
let loading: Promise<FnfFont | undefined> | undefined;

/** One decoded sheet kept alive for the page: its `blob:` object URL and decoded image. */
type CachedSheet = {
  readonly image: HTMLImageElement;
  readonly objectUrl: string;
};

/**
 * Decoded sheet images kept alive for the page, keyed by source URL (T-552).
 * WHY: Object URLs live for the page because the font has only a small fixed set of sheets (6 per tier); keeping
 * them avoids re-fetching and re-decoding on every center/bottom print.
 */
const decodedSheets = new Map<string, CachedSheet>();

/** In-flight decode promises, keyed by source URL, so concurrent dialogs share one request (T-552). */
const pendingSheets = new Map<string, Promise<string | undefined>>();

/** Sheet URL for one sheet name at the active quality tier. */
const sheetUrl = (sheet: string, reviewed: boolean) =>
  gameFileUrl(
    reviewed ? `reviewed-hud/${sheet.toLowerCase()}` : `gui-font/${sheet}`
  );

/**
 * Fetches one sheet URL once per page in anonymous CORS mode (matching commit 477a80d0), decodes it into an object
 * URL, and caches it so CSS `background-image` uses the `blob:` URL and never issues a second `no-cors` request
 * (T-552).
 */
const decodeSheet = (url: string): Promise<string | undefined> => {
  const cached = decodedSheets.get(url);

  if (cached !== undefined) {
    return Promise.resolve(cached.objectUrl);
  }
  const pending = pendingSheets.get(url);

  if (pending !== undefined) {
    return pending;
  }
  const promise = (async () => {
    let objectUrl: string | undefined;

    try {
      const response = await fetch(url, {
        credentials: 'omit',
        mode: 'cors'
      });

      if (!response.ok) {
        return undefined;
      }
      const blob = await response.blob();

      objectUrl = URL.createObjectURL(blob);
      const image = new Image();

      image.crossOrigin = 'anonymous';
      image.src = objectUrl;
      await image.decode();
      decodedSheets.set(url, { image, objectUrl });

      return objectUrl;
    } catch {
      if (objectUrl !== undefined) {
        URL.revokeObjectURL(objectUrl);
      }

      return undefined;
    } finally {
      pendingSheets.delete(url);
    }
  })();

  pendingSheets.set(url, promise);

  return promise;
};

/** Fetches and parses the `.fnf` from the build's game files. */
const loadFont = async () => {
  const response = await fetch(gameFileUrl(`gui-font/${FONT}.fnf`));

  if (!response.ok) {
    return undefined;
  }
  const font = parseFnf(await response.text());

  return font instanceof Error ? undefined : font;
};

/** Returns the shared font promise, starting the fetch once. */
const getPrintFont = () => {
  loading ??= loadFont().catch(() => undefined);

  return loading;
};

/**
 * Preloads and decodes every sheet of the center-print font for the active texture quality so the first message does
 * not stall on network or decode (T-552).
 */
export const preloadCenterPrintSheets = (font?: FnfFont) => {
  /** Decodes every sheet of the loaded font for the active quality tier. */
  const warm = (loaded: FnfFont | undefined) => {
    if (loaded === undefined) {
      return;
    }
    const reviewed = readTextureQuality() !== 'classic';

    for (let index = 0; index < loaded.sheetCount; index++) {
      void decodeSheet(sheetUrl(fnfSheetName(loaded.face, index), reviewed));
    }
  };

  if (font !== undefined) {
    warm(font);

    return;
  }
  void getPrintFont().then(warm);
};

/** Releases cached object URLs and clears the module-level sheet decode cache (for unit tests). */
export const resetCenterPrintSheetCache = () => {
  for (const entry of decodedSheets.values()) {
    URL.revokeObjectURL(entry.objectUrl);
  }
  decodedSheets.clear();
  pendingSheets.clear();
};

/** The loaded font as a signal: undefined until it loads. */
const createPrintFont = () => {
  const [font, setFont] = createSignal<FnfFont | undefined>();

  void getPrintFont().then((loaded) => {
    // A write after the HUD is gone changes a signal nothing reads any more.
    setFont(loaded);
  });

  return font;
};

/** One dialog: a rectangle holding the message's lines, each centred in the text control (`<just:center>`). */
export const PrintDialog = (props: {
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

  const quality = createTextureQuality();
  const [ready, setReady] = createSignal<ReadonlyMap<string, string>>(
    new Map()
  );
  createEffect(
    () => ({
      reviewed: quality() !== 'classic',
      sheets: new Set(glyphs().map(({ sheet }) => sheet))
    }),
    ({ reviewed, sheets }) => {
      let active = true;
      for (const sheet of sheets) {
        const url = sheetUrl(sheet, reviewed);
        const cached = decodedSheets.get(url);
        if (cached !== undefined) {
          if (untrack(ready).get(sheet) !== cached.objectUrl) {
            setReady((current) =>
              new Map(current).set(sheet, cached.objectUrl)
            );
          }
          continue;
        }
        void decodeSheet(url).then((objectUrl) => {
          if (!active) return;
          if (objectUrl !== undefined) {
            setReady((current) => new Map(current).set(sheet, objectUrl));
          } else if (!untrack(ready).has(sheet)) {
            setReady((current) =>
              new Map(current).set(sheet, gameFileUrl(`gui-font/${sheet}`))
            );
          }
        });
      }
      return () => {
        active = false;
      };
    }
  );

  /** CSS keeps each visible sheet until the replacement has decoded, and uses already-cached object URLs immediately. */
  const background = (sheet: string) => {
    const url = ready().get(sheet);

    if (url !== undefined) {
      return `url(${url})`;
    }
    const cached = decodedSheets.get(sheetUrl(sheet, quality() !== 'classic'));

    return cached === undefined ? undefined : `url(${cached.objectUrl})`;
  };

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
              'background-image': background(placed().sheet),
              'background-position': `-${String(placed().glyph.x)}px -${String(placed().glyph.y)}px`,
              'background-size': '256px 256px',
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
      <PrintDialog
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
