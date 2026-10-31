/** A named byte range of a DSO file. */
export type Section = {
  readonly end: number;
  readonly name: string;
  readonly start: number;
};

/** Reads a little-endian word, or -1 when it would pass the end of the file. */
const wordAt = (bytes: Uint8Array, offset: number) =>
  offset + 4 <= bytes.length
    ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
        offset,
        true
      )
    : -1;

/**
 * Splits a version 33 file into its sections by walking the size fields, as far as the bytes allow (a truncated or
 * damaged file yields the sections found before the damage). The comparer uses it only to name where two files differ.
 */
export const sectionsOf = (bytes: Uint8Array): readonly Section[] => {
  const sections: Section[] = [];
  let offset = 0;

  /** Closes a section at `end`, clamped to the file, and moves the cursor there. */
  const close = (name: string, end: number) => {
    sections.push({ end: Math.min(end, bytes.length), name, start: offset });
    offset = Math.min(end, bytes.length);
  };

  close('version', 4);

  for (const name of [
    'global strings',
    'global floats',
    'function strings',
    'function floats'
  ]) {
    const count = wordAt(bytes, offset);

    if (count < 0) {
      return sections;
    }

    close(name, offset + 4 + count * (name.includes('floats') ? 8 : 1));
  }

  const codeSize = wordAt(bytes, offset);
  const pairs = wordAt(bytes, offset + 4);

  if (codeSize < 0 || pairs < 0) {
    return sections;
  }

  close('code header', offset + 8);

  let cursor = offset;

  for (let index = 0; index < codeSize && cursor < bytes.length; index++) {
    cursor += bytes[cursor] === 0xff ? 5 : 1;
  }

  close('code', cursor);
  close('line table', offset + pairs * 8);

  const identCount = wordAt(bytes, offset);

  if (identCount < 0) {
    return sections;
  }

  cursor = offset + 4;

  for (let index = 0; index < identCount; index++) {
    const count = wordAt(bytes, cursor + 4);

    if (count < 0) {
      break;
    }

    cursor += 8 + count * 4;
  }

  close('ident table', cursor);

  return sections;
};

/** Renders a byte, or says the file ended. */
const hexByte = (value: number | undefined) =>
  value === undefined ? 'end of file' : `0x${value.toString(16)}`;

/** The first place two files differ: the section, the byte offset in the file and in the section, and both values. */
export type Difference = {
  readonly actual: string;
  readonly expected: string;
  readonly offset: number;
  readonly section: string;
  readonly sectionOffset: number;
};

/** Compares two files byte for byte; returns null when they are identical. */
export const firstDifference = (
  expected: Uint8Array,
  actual: Uint8Array
): Difference | null => {
  const length = Math.max(expected.length, actual.length);

  for (let offset = 0; offset < length; offset++) {
    if (expected[offset] !== actual[offset]) {
      const section =
        sectionsOf(expected).find(
          (candidate) => offset >= candidate.start && offset < candidate.end
        ) ?? sectionsOf(expected).at(-1);

      return {
        actual: hexByte(actual[offset]),
        expected: hexByte(expected[offset]),
        offset,
        section: section?.name ?? 'unknown',
        sectionOffset: offset - (section?.start ?? 0)
      };
    }
  }

  return null;
};
