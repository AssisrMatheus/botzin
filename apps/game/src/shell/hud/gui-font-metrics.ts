// The original's GUI bitmap font (T-115): a Torque `GOldFont` `.gft` (`base/client/ui/cache/Arial_14.gft`), converted
// by `tooling/gft-convert` into one PNG sheet and a metrics JSON (`work/converted/client/ui/cache`, local only,
// INV-ORIGINALS-002; layout in `docs/research/gft-fonts.md`). Text is laid out and placed glyph by glyph as stock
// `dglDrawText` does it: the pen advances by each glyph's `xIncrement`, and a glyph's quad sits at
// `x + xOrigin`, `y + baseline - yOrigin`, `width` x `height` texels of the sheet.
// This half is pure and shared with the DOM HUD (`gui-text.tsx`, `CenterPrint.tsx`); the shell never imports `scenes/`, so it
// sits here and the match scene's atlas (`scenes/match/hud/gui-font.ts`) imports it.

/** One glyph record in the metrics JSON (`charFields` order). */
export type GlyphMetrics = {
  /** Rows of the glyph. */
  readonly height: number;
  /** Sheet index; `-1` marks a character that is not drawn. */
  readonly sheet: number;
  /** Glyph width in pixels. */
  readonly width: number;
  /** Left edge on the sheet. */
  readonly x: number;
  /** Pen advance in whole pixels. */
  readonly xIncrement: number;
  /** Pen offset applied before drawing. */
  readonly xOrigin: number;
  /** Top edge on the sheet. */
  readonly y: number;
  /** Rows from the baseline up to the glyph's top. */
  readonly yOrigin: number;
};

/** The font's metrics as `gft-convert` writes them. */
export type GuiFontMetrics = {
  /** Rows from the cell's top to the baseline (`GFont::getBaseline`). */
  readonly baseline: number;
  /** The glyph table, indexed through `remap`. */
  readonly chars: readonly GlyphMetrics[];
  /** The cell height (`GFont::getHeight`). */
  readonly height: number;
  /** Character code to `chars` index; `-1` means no glyph. */
  readonly remap: readonly number[];
};

/** The glyph for a character code, through the remap table (`GFont::getCharInfo`); `undefined` when the font has none. */
export const glyphOf = (metrics: GuiFontMetrics, code: number) => {
  const index = metrics.remap[code];

  return index === undefined || index < 0 ? undefined : metrics.chars[index];
};

/**
 * Lays a string out as `GFont` does: each glyph advances its whole-pixel `xIncrement`, a string's width is their sum
 * (`getStrWidth`), and a character the font has no glyph for advances nothing. Returns each glyph's pen x from the
 * string's left edge and the width.
 */
export const glyphLayout = (metrics: GuiFontMetrics, text: string) => {
  const xs: number[] = [];
  let width = 0;

  // By code point, as `for (const character of text)` walks it, without the string iterator.
  for (let index = 0; index < text.length;) {
    const code = text.codePointAt(index) ?? 0;

    index += code > 0xff_ff ? 2 : 1;
    xs.push(width);
    width += glyphOf(metrics, code)?.xIncrement ?? 0;
  }

  return { width, xs };
};

/** Reads the JSON `gft-convert` writes; returns an `Error` for anything else. */
export const parseGuiFontMetrics = (text: string) => {
  const raw: unknown = JSON.parse(text);

  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('height' in raw) ||
    !('baseline' in raw) ||
    !('remap' in raw) ||
    !('chars' in raw) ||
    typeof raw.height !== 'number' ||
    typeof raw.baseline !== 'number' ||
    !Array.isArray(raw.remap) ||
    !Array.isArray(raw.chars)
  ) {
    return new Error('the GUI font metrics are malformed');
  }

  const chars = (raw.chars as number[][]).map(
    ([sheet, x, y, width, height, xOrigin, yOrigin, xIncrement]) => ({
      height: height ?? 0,
      sheet: sheet ?? -1,
      width: width ?? 0,
      x: x ?? 0,
      xIncrement: xIncrement ?? 0,
      xOrigin: xOrigin ?? 0,
      y: y ?? 0,
      yOrigin: yOrigin ?? 0
    })
  );

  return {
    baseline: raw.baseline,
    chars,
    height: raw.height,
    remap: raw.remap as number[]
  } satisfies GuiFontMetrics;
};
