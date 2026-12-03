// Parser of the original's `.fnf` bitmap fonts (`Impact_Bold_Italic_80.fnf`): the text glyph table of
// `docs/research/asset-formats.md` ("`.fnf`"), read as `FUN_00467060` of the original reads it
// (`work/t-049/full.dis`). The result is the same metrics shape the `.gft` fonts use, so `glyphLayout` and `glyphOf`
// lay it out. Dev only: the file comes from the dev server (spec: docs/specs/release/versions.md#static-release-staging).
import type { GuiFontMetrics } from './gui-font-metrics.ts';

/** A parsed `.fnf`: the metrics, and how many `<face>NNN.png` sheets it names. */
export type FnfFont = {
  readonly face: string;
  readonly metrics: GuiFontMetrics;
  readonly sheetCount: number;
};

/** The sheet file name of sheet `index`: `%s/%s%03d.png` (`bin:0x467320`). */
export const fnfSheetName = (face: string, index: number) =>
  `${face}${String(index).padStart(3, '0')}.png`;

/**
 * Reads a `.fnf` file. Rows are `code, sheet, x, y, width, height, s, a`; a glyph sits `s` pixels left of the pen and
 * the pen moves `a - s` (`xOrigin = -s`, `xIncrement = a - s`, `yOrigin = 0`, baseline 0); the space (32) has no ink and
 * advances `a` (`bin:0x467242-0x46726d`). Returns an `Error` for a bad magic, version or row.
 */
export const parseFnf = (text: string) => {
  const lines = text.split(/\r?\n/);

  if (lines[0] !== 'FNF') {
    return new Error('not a FNF file');
  }
  if (lines[1] !== '1') {
    return new Error('invalid FNF version');
  }
  const face = lines[2] ?? '';
  const [count = 0, sheetCount = 0, , , height = 0] = (lines[3] ?? '')
    .split(' ')
    .map(Number);
  const chars: GuiFontMetrics['chars'][number][] = [];
  const remap = Array.from<number>({ length: 256 }).fill(-1);

  for (let row = 0; row < count; row++) {
    const fields = (lines[4 + row] ?? '').split('\t').map(Number);

    if (
      fields.length !== 8 ||
      fields.some((field) => !Number.isInteger(field))
    ) {
      return new Error(`bad FNF glyph row ${String(row)}`);
    }
    const [
      code = 0,
      sheet = 0,
      x = 0,
      y = 0,
      width = 0,
      rows = 0,
      s = 0,
      a = 0
    ] = fields;
    const space = code === 32;

    remap[code] = chars.length;
    chars.push({
      height: space ? 0 : rows,
      sheet,
      width: space ? 0 : width,
      x,
      xIncrement: space ? a : a - s,
      xOrigin: -s,
      y,
      yOrigin: 0
    });
  }

  return {
    face,
    metrics: { baseline: 0, chars, height, remap },
    sheetCount
  } satisfies FnfFont;
};
