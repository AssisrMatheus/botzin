import { AssetParseError, type Reader, report } from './reader.ts';

const FNF_MAGIC = 'FNF';
const FNF_VERSION = 1;
/** Glyph rows carry eight tab-separated integers. */
const GLYPH_FIELDS = 8;
const HEADER_FIELDS = 5;

/** Splits the integers on one line, returning `undefined` when any token is not an integer. */
const integers = (line: string, separator: RegExp) => {
  const tokens = line.trim().split(separator);
  const values = tokens.map(Number);

  return values.every(Number.isInteger) && tokens.every((token) => token !== '')
    ? values
    : undefined;
};

/** Parses a Botzin `.fnf` text font definition: magic, version, face name, header, glyph rows. */
export const parseFnf = (reader: Reader) => {
  const lines = reader.text(reader.remaining()).split(/\r?\n/);
  const [magic, versionLine, face, headerLine, ...rows] = lines;
  const glyphRows = rows.filter((row) => row !== '');

  if (magic !== FNF_MAGIC) {
    return new AssetParseError(
      'bad-structure',
      `first line is ${JSON.stringify(magic)}, expected "FNF"`,
      0
    );
  }

  const version = Number(versionLine);

  if (version !== FNF_VERSION) {
    return new AssetParseError(
      'unsupported-version',
      `FNF version line ${JSON.stringify(versionLine)}`,
      0
    );
  }

  const header = integers(headerLine ?? '', /\s+/);

  if (header?.length !== HEADER_FIELDS) {
    return new AssetParseError(
      'bad-structure',
      `header line ${JSON.stringify(headerLine)} is not ${String(HEADER_FIELDS)} integers`,
      0
    );
  }

  const [glyphCount = 0, sheets = 0, firstChar = 0, lastChar = 0, height = 0] =
    header;
  const glyphs = glyphRows.map((row) => integers(row, /\t/));

  if (glyphs.some((glyph) => glyph?.length !== GLYPH_FIELDS)) {
    return new AssetParseError(
      'bad-structure',
      `a glyph row is not ${String(GLYPH_FIELDS)} tab-separated integers`,
      0
    );
  }

  if (glyphs.length !== glyphCount) {
    return new AssetParseError(
      'bad-structure',
      `header says ${String(glyphCount)} glyphs, file has ${String(glyphs.length)}`,
      0
    );
  }

  return report('fnf', String(version), {
    face: face ?? '',
    firstChar,
    glyphs: glyphCount,
    height,
    lastChar,
    sheets
  });
};
