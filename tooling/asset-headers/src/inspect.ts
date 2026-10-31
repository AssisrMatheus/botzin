import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

import { parseDif } from './dif.ts';
import { parseDsq } from './dsq.ts';
import { parseDts } from './dts.ts';
import { parseFnf } from './fnf.ts';
import { findFrequencyTable } from './huffman.ts';
import { type InspectContext, parseMv } from './mv.ts';
import { AssetParseError, createReader } from './reader.ts';
import { parseTer } from './ter.ts';

/** Header parser per file extension (lowercase, without the dot). */
const PARSERS = {
  dif: parseDif,
  dsq: parseDsq,
  dts: parseDts,
  fnf: parseFnf,
  mv: parseMv,
  ter: parseTer
} as const;

/** Formats this tool can read. */
export type InspectedFormat = keyof typeof PARSERS;

/** Lists the formats this tool reads, in table order. */
export const INSPECTED_FORMATS = Object.keys(PARSERS) as InspectedFormat[];

/** Narrows an untrusted extension to a format this tool reads. */
export const isInspected = (extension: string): extension is InspectedFormat =>
  Object.hasOwn(PARSERS, extension);

/** Returns the lowercase extension without its dot. */
export const extensionOf = (path: string) =>
  extname(path).slice(1).toLowerCase();

/** Parses one file's bytes with the parser its extension selects; unknown extensions fail as values. */
export const inspectBytes = (
  path: string,
  bytes: Uint8Array,
  context: InspectContext = {}
) => {
  const extension = extensionOf(path);

  if (!isInspected(extension)) {
    return new AssetParseError(
      'unknown-format',
      `no header reader for .${extension}`,
      0
    );
  }

  return PARSERS[extension](createReader(bytes), context);
};

/** Lists every file under `root`, sorted by path so output is stable across runs. */
export const listFiles = (root: string) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted();

/** Reads and inspects one file from disk. */
export const inspectFile = (path: string, context: InspectContext = {}) => {
  const bytes = readFileSync(path);

  return { bytes: bytes.length, result: inspectBytes(path, bytes, context) };
};

/** Reads the Huffman frequency table that `.mv` string keys need from the game executable, if it can be read. */
export const loadContext = (executable: string): InspectContext => {
  if (!existsSync(executable)) {
    return {};
  }

  const huffmanFrequencies = findFrequencyTable(readFileSync(executable));

  return huffmanFrequencies ? { huffmanFrequencies } : {};
};
