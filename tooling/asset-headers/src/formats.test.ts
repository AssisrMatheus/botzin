import { describe, expect, test } from 'bun:test';

import { findFrequencyTable } from './huffman.ts';
import { inspectBytes } from './inspect.ts';
import { AssetParseError } from './reader.ts';

/** Concatenates little-endian 32-bit words into a byte array. */
const words = (...values: number[]) =>
  new Uint8Array(new Uint32Array(values).buffer);

/** Encodes ASCII text as bytes. */
const ascii = (text: string) => new TextEncoder().encode(text);

/** Joins byte arrays. */
const join = (...parts: Uint8Array[]) =>
  Uint8Array.from(parts.flatMap((part) => [...part]));

/** Writes `[bits, value]` fields least significant bit first (Torque `BitStream` order), zero padded to a byte. */
const bitPacked = (fields: readonly (readonly [number, number])[]) => {
  const bits = fields.flatMap(([count, value]) =>
    Array.from(
      { length: count },
      (_, index) => Math.floor(value / 2 ** index) % 2
    )
  );
  const bytes = new Uint8Array(Math.ceil(bits.length / 8));

  bits.forEach((bit, index) => {
    bytes[index >> 3] = (bytes[index >> 3] ?? 0) | (bit << (index & 7));
  });

  return bytes;
};

/** Bit fields of a 32-bit float. */
const float = (value: number): [number, number] => [
  32,
  new DataView(new Float32Array([value]).buffer).getUint32(0, true)
];

/** Fields of a key list holding one transform key (count 1, type 1, tick, position, rotation, interpolation 1). */
const transformKey = (tick: number): [number, number][] => [
  [16, 1],
  [2, 1],
  [16, tick],
  float(1),
  float(2),
  float(3),
  float(0),
  float(0),
  float(0),
  float(1),
  [2, 1]
];

/** Fields of a key list holding one script key with an uncompressed string. */
const scriptKey = (tick: number, text: string): [number, number][] => [
  [16, 1],
  [2, 2],
  [16, tick],
  [1, 0],
  [8, text.length],
  ...Array.from(text, (char): [number, number] => [8, char.codePointAt(0) ?? 0])
];

/** Wraps a payload in the file layout: one record, slot 0, then its size and bytes. */
const movie = (payload: Uint8Array) =>
  join(words(1, 0, payload.length), payload);

describe('inspectBytes', () => {
  test('mv: decodes one transform key and the zero padding to the last byte', () => {
    const result = inspectBytes('a.mv', movie(bitPacked(transformKey(7))));

    expect(result).toMatchObject({
      fields: {
        actors: 1,
        interpolation: '1',
        lastTick: 7,
        paddingBits: '4',
        transformKeys: 1
      },
      format: 'mv',
      ok: true,
      version: '1'
    });
  });

  test('mv: rejects a payload size that leaves a byte unread', () => {
    const payload = bitPacked(transformKey(7));
    const result = inspectBytes(
      'a.mv',
      movie(join(payload, new Uint8Array(1)))
    );

    expect(result).toBeInstanceOf(AssetParseError);
  });

  test('mv: rejects bytes after the last record', () => {
    const result = inspectBytes(
      'a.mv',
      join(movie(bitPacked(transformKey(7))), new Uint8Array(1))
    );

    expect(result).toBeInstanceOf(AssetParseError);
  });

  test('mv: rejects non-zero padding bits', () => {
    const payload = bitPacked(transformKey(7));

    payload[payload.length - 1] = (payload.at(-1) ?? 0) | 0x80;

    expect(inspectBytes('a.mv', movie(payload))).toBeInstanceOf(
      AssetParseError
    );
  });

  test('mv: reads a raw script key and asks for the table only when it is missing', () => {
    const payload = bitPacked(scriptKey(3, 'hi'));
    const file = movie(payload);

    expect(inspectBytes('a.mv', file)).toBeInstanceOf(AssetParseError);
    expect(
      inspectBytes('a.mv', file, { huffmanFrequencies: new Array(256).fill(0) })
    ).toMatchObject({ fields: { scriptKeys: 1, scripts: '3:hi' }, ok: true });
  });

  test('mv: rejects an unknown key type', () => {
    const result = inspectBytes(
      'a.mv',
      movie(
        bitPacked([
          [16, 1],
          [2, 3],
          [16, 0]
        ])
      )
    );

    expect(result).toBeInstanceOf(AssetParseError);
  });

  test('findFrequencyTable: locates the engine table by its first words', () => {
    const table = new Uint32Array(256).map((_, index) =>
      index === 9 ? 329 : index === 10 ? 21 : 0
    );
    const binary = join(
      new Uint8Array(13),
      new Uint8Array(table.buffer),
      new Uint8Array(5)
    );

    expect(findFrequencyTable(binary)?.slice(8, 12)).toEqual([0, 329, 21, 0]);
    expect(findFrequencyTable(new Uint8Array(64))).toBeUndefined();
  });

  test('fnf: parses a face, header and glyph rows', () => {
    const text =
      'FNF\r\n1\r\nFace\r\n1 1 65 65 10\r\n65\t0\t0\t0\t5\t10\t0\t5\r\n';
    const result = inspectBytes('a.fnf', ascii(text));

    expect(result).toMatchObject({
      fields: { face: 'Face', glyphs: 1, sheets: 1 },
      ok: true
    });
  });

  test('fnf: rejects a glyph count that disagrees with the rows', () => {
    const result = inspectBytes(
      'a.fnf',
      ascii('FNF\r\n1\r\nFace\r\n2 1 65 65 10\r\n65\t0\t0\t0\t5\t10\t0\t5\r\n')
    );

    expect(result).toBeInstanceOf(AssetParseError);
  });

  test('dsq: parses an empty v24 file and rejects trailing bytes', () => {
    // version, nodes, legacy, objects, five node-state counts, ground count, object states, sequences, triggers
    const empty = words(24, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);

    expect(inspectBytes('a.dsq', empty)).toMatchObject({
      ok: true,
      version: '24'
    });
    expect(
      inspectBytes('a.dsq', join(empty, new Uint8Array(1)))
    ).toBeInstanceOf(AssetParseError);
  });

  test('dts: a version newer than stock TGE fails as unsupported', () => {
    const result = inspectBytes('a.dts', words(30));

    expect(result).toBeInstanceOf(AssetParseError);
    expect((result as AssetParseError).code).toBe('unsupported-version');
  });

  test('dts: versions below 19 are recognised without parsing the old layout', () => {
    expect(inspectBytes('a.dts', words((117 << 16) | 18))).toMatchObject({
      ok: true,
      version: '18'
    });
  });

  test('dif: reads the resource and first interior headers', () => {
    const floats = new Uint8Array(
      new Float32Array([-1, -2, -3, 1, 2, 3]).buffer
    );
    const result = inspectBytes(
      'a.dif',
      join(words(44), new Uint8Array([0]), words(1, 0, 0, 128), floats)
    );

    expect(result).toMatchObject({
      fields: { detailLevels: 1, firstDetailMinPixels: 128 },
      ok: true
    });
  });

  test('ter: parses a v3 terrain with no materials', () => {
    const cells = 256 * 256;
    const body = join(
      new Uint8Array([3]),
      new Uint8Array(cells * 2),
      new Uint8Array(cells),
      new Uint8Array(8), // eight empty material names
      words(0, 0) // empty texture and heightfield scripts
    );

    expect(inspectBytes('a.ter', body)).toMatchObject({
      format: 'ter',
      ok: true,
      version: '3'
    });
  });

  test('unknown extensions fail as values', () => {
    expect(inspectBytes('a.xyz', new Uint8Array(0))).toBeInstanceOf(
      AssetParseError
    );
  });
});
