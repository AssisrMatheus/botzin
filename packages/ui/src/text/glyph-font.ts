// spec: docs/specs/ui/components.md#glyph-text
// ADR 0036
// The original's bitmap fonts as data (T-115, T-422): a Torque `.gft` cache converted by `tooling/gft-convert` into
// sheets and a metrics JSON (`docs/research/gft-fonts.md`). Text is laid out and placed glyph by glyph as stock
// `dglDrawText` does it (`vendor/Torque-Marble-Blast-Gold/engine/dgl/dgl.cc:333-349`): the pen advances by each
// glyph's whole-pixel `xIncrement`, and a glyph's quad sits at `x + xOrigin`, `y + baseline - yOrigin`, `width` x
// `height` texels of its sheet. A text control places the string in its box as `GuiTextCtrl` does (left, centred
// with the remainder dropped, or right; centred vertically, the remainder dropped). Pure: no fetch, no DOM; the caller
// loads the files: the development route's per-font files, or the glyph atlas of a released `ui/atlases` bundle (T-424,
// ADR 0042: the owner ships the original's glyphs).

/** A loaded bitmap font: its metrics and its sheets, by sheet index. */
export type GlyphFont = {
  readonly metrics: GuiFontMetrics;
  readonly sheets: readonly GlyphSheet[];
};

/** How a text control places its string in its box. */
export type GlyphJustify = 'center' | 'left' | 'right';

/** One glyph record of the metrics JSON (`charFields` order). */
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

/** One sheet of a loaded font: where its image is and its size in pixels. */
export type GlyphSheet = {
  readonly height: number;
  readonly url: string;
  readonly width: number;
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

/** One glyph placed in a text box, in pixels of the font (frame units). */
export type PlacedGlyph = {
  readonly glyph: GlyphMetrics;
  readonly left: number;
  readonly sheet: GlyphSheet;
  readonly top: number;
};

/**
 * The glyph for a character code, through the remap table (`GFont::getCharInfo`).
 * @param metrics the font's metrics
 * @param code the character code
 * @returns the glyph, or undefined when the font has none
 */
export const glyphOf = (metrics: GuiFontMetrics, code: number) => {
  const index = metrics.remap[code];

  return index === undefined || index < 0 ? undefined : metrics.chars[index];
};

/**
 * Lays a string out as `GFont` does: each glyph advances its whole-pixel `xIncrement`, a string's width is their sum
 * (`getStrWidth`), and a character the font has no glyph for advances nothing.
 * @param metrics the font's metrics
 * @param text the string
 * @returns each code point's pen x from the string's left edge, and the width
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

/**
 * Where a text control's string starts in its box (stock `GuiTextCtrl::onRender` with `renderJustifiedText`): left at
 * 0, right at the box's width less the text's, centred with the remainder dropped; vertically centred the same way
 * unless the font is taller than the box.
 * @param extent the box's size
 * @param extent.height its height
 * @param extent.width its width
 * @param textWidth the string's width
 * @param fontHeight the font's cell height
 * @param justify the control's justification
 * @returns the string's top-left in the box
 */
export const justifiedOrigin = (
  extent: { readonly height: number; readonly width: number },
  textWidth: number,
  fontHeight: number,
  justify: GlyphJustify
) => ({
  left:
    justify === 'right'
      ? extent.width - textWidth
      : justify === 'center'
        ? Math.trunc((extent.width - textWidth) / 2)
        : 0,
  top:
    fontHeight > extent.height
      ? 0
      : Math.trunc((extent.height - fontHeight) / 2)
});

/**
 * Every inked glyph of a string placed in a text box, as `dglDrawText` draws it from the justified origin.
 * @param font the loaded font
 * @param text the string
 * @param extent the box's size in frame units
 * @param extent.height its height
 * @param extent.width its width
 * @param justify the control's justification
 * @returns the glyphs, left to right
 */
export const placeGlyphs = (
  font: GlyphFont,
  text: string,
  extent: { readonly height: number; readonly width: number },
  justify: GlyphJustify
): readonly PlacedGlyph[] => {
  const layout = glyphLayout(font.metrics, text);
  const origin = justifiedOrigin(
    extent,
    layout.width,
    font.metrics.height,
    justify
  );
  const placed: PlacedGlyph[] = [];
  let index = 0;

  for (let at = 0; at < text.length; index += 1) {
    const code = text.codePointAt(at) ?? 0;

    at += code > 0xff_ff ? 2 : 1;
    const glyph = glyphOf(font.metrics, code);
    const sheet = glyph === undefined ? undefined : font.sheets[glyph.sheet];

    if (
      glyph !== undefined &&
      sheet !== undefined &&
      glyph.width > 0 &&
      glyph.height > 0
    ) {
      placed.push({
        glyph,
        left: origin.left + (layout.xs[index] ?? 0) + glyph.xOrigin,
        sheet,
        top: origin.top + font.metrics.baseline - glyph.yOrigin
      });
    }
  }

  return placed;
};

/**
 * Reads the metrics JSON `gft-convert` writes.
 * @param text the JSON
 * @returns the metrics, or an Error for anything else
 */
export const parseGuiFontMetrics = (text: string): Error | GuiFontMetrics =>
  metricsOf(JSON.parse(text));

/**
 * Reads the metrics of one parsed font record (`gft-convert`'s JSON, or one font of the glyph atlas).
 * @param raw the parsed record
 * @returns the metrics, or an Error for anything else
 */
const metricsOf = (raw: unknown): Error | GuiFontMetrics => {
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
  };
};

/**
 * Reads a whole font from the metrics JSON, its sheets resolved against the folder they are served from.
 * @param text the JSON (`<stem>.json`, with `sheets: [{ file, width, height }]`)
 * @param base the folder's URL, ending in `/`
 * @returns the font, or an Error when the JSON is malformed
 */
export const parseGlyphFont = (text: string, base: string): Error | GlyphFont =>
  glyphFontOf(JSON.parse(text), base);

/**
 * Reads one parsed font record with its sheets resolved against `base`.
 * @param record the parsed record
 * @param base the folder's URL, ending in `/`
 * @returns the font, or an Error when the record is malformed
 */
const glyphFontOf = (record: unknown, base: string): Error | GlyphFont => {
  const metrics = metricsOf(record);
  if (metrics instanceof Error) return metrics;
  const raw = record as { readonly sheets?: unknown };
  if (!Array.isArray(raw.sheets)) {
    return new Error('the GUI font sheets are malformed');
  }
  const sheets: GlyphSheet[] = [];
  for (const entry of raw.sheets as unknown[]) {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      !('file' in entry) ||
      !('width' in entry) ||
      !('height' in entry) ||
      typeof entry.file !== 'string' ||
      typeof entry.width !== 'number' ||
      typeof entry.height !== 'number'
    ) {
      return new Error('the GUI font sheets are malformed');
    }
    sheets.push({
      height: entry.height,
      url: `${base}${entry.file}`,
      width: entry.width
    });
  }
  return { metrics, sheets };
};

// spec: docs/specs/ui/components.md#glyph-text
// ADR 0042
/**
 * Reads the glyph atlas `asset-pack atlas` writes (`client/ui/atlas/glyphs.json`, T-424): one record per cached font,
 * each shaped like `gft-convert`'s JSON with one sheet, the atlas image, and its glyphs at their cells.
 * @param text the JSON
 * @param base the URL of the folder holding the atlas image, ending in `/`
 * @returns the fonts by stem (`Ozone_24`), or an Error when the JSON or a font in it is malformed
 */
export const parseGlyphAtlas = (
  text: string,
  base: string
): Error | ReadonlyMap<string, GlyphFont> => {
  const raw: unknown = JSON.parse(text);
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('fonts' in raw) ||
    typeof raw.fonts !== 'object' ||
    raw.fonts === null
  ) {
    return new Error('the glyph atlas is malformed');
  }
  const fonts = new Map<string, GlyphFont>();
  for (const [stem, record] of Object.entries(raw.fonts)) {
    const font = glyphFontOf(record, base);
    if (font instanceof Error) return new Error(`${stem}: ${font.message}`);
    fonts.set(stem, font);
  }
  return fonts;
};
