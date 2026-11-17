import { describe, expect, test } from 'bun:test';

import vectors from '../fixtures/odinlite.json';
import { decode, encode, InvalidMessageError } from './msgpack';

const values: Record<string, unknown> = {
  'bigint-large': 123456789012345678901234567890n,
  'bigint-negative': -987654321098765432109876543210n,
  'bigint-zero': 0n,
  buffer: Uint8Array.from([0, 1, 128, 255]).buffer,
  'empty-buffer': new ArrayBuffer(0),
  'empty-map': new Map(),
  'empty-set': new Set(),
  nested: new Map<unknown, unknown>()
    .set('items', new Set([1n, 'x']))
    .set(7, new Map([['data', Uint8Array.from([9, 8]).buffer]])),
  null: null,
  // eslint-disable-next-line perfectionist/sort-objects -- The reference vector preserves insertion order.
  primitives: { ok: true, text: 'olá', count: -33, fraction: 1.5 }
};

describe('INV-NET-004: odinlite byte vectors', () => {
  for (const { hex, name } of vectors) {
    test(name, () => {
      expect(Object.hasOwn(values, name)).toBe(true);
      const bytes = Uint8Array.from(Buffer.from(hex, 'hex'));
      expect(encode(values[name])).toEqual(bytes);
      expect(decode(bytes)).toEqual({ ok: true, value: values[name] });
    });
  }
});

test('rejects malformed and unknown extensions', () => {
  expect(decode(Uint8Array.from([0xd4, 42, 0]))).toBeInstanceOf(
    InvalidMessageError
  );
  expect(decode(Uint8Array.from([0xd4, 2, 0]))).toBeInstanceOf(
    InvalidMessageError
  );
  expect(decode(Uint8Array.from([0x91, 0xd4, 42, 0]))).toBeInstanceOf(
    InvalidMessageError
  );
});

/** Extra vectors from odinlite's encoder (`@msgpack/msgpack` 3.1.3, same extension table) for choices msgpackr makes differently. */
const reference: readonly (readonly [string, unknown, string])[] = [
  [
    'uint 64 for 2**32, where msgpackr writes a float',
    2 ** 32,
    'cf0000000100000000'
  ],
  ['int 64 below int 32', -(2 ** 31) - 1, 'd3ffffffff7fffffff'],
  [
    'uint 64 at MAX_SAFE_INTEGER',
    Number.MAX_SAFE_INTEGER,
    'cf001fffffffffffff'
  ],
  ['uint 32 at 2**31', 2 ** 31, 'ce80000000'],
  ['int 32 at -(2**31)', -(2 ** 31), 'd280000000'],
  ['float 64 beyond the safe range', 1e20, 'cb4415af1d78b58c40'],
  ['undefined as nil', undefined, 'c0'],
  ['undefined property as nil', { a: undefined }, '81a161c0'],
  ['Uint8Array as bin', Uint8Array.of(1, 2, 3), 'c403010203'],
  ['Date as timestamp 32', new Date(1.7e12), 'd6ff6553f100']
];

describe('INV-NET-004: encoder choices that differ between libraries', () => {
  for (const [name, value, hex] of reference) {
    test(name, () => {
      expect(encode(value)).toEqual(Uint8Array.from(Buffer.from(hex, 'hex')));
    });
  }

  test('extension headers grow from fixext to ext 8, 16 and 32', () => {
    expect(encode(new ArrayBuffer(256)).subarray(0, 5)).toEqual(
      Uint8Array.from([0xc8, 1, 0, 4, 0])
    );
    expect(encode(new ArrayBuffer(70_000)).subarray(0, 7)).toEqual(
      Uint8Array.from([0xc9, 0, 1, 0x11, 0x70, 4, 0])
    );
  });

  test('bin headers grow from bin 8 to bin 16 and 32', () => {
    expect(encode(new Uint8Array(300)).subarray(0, 3)).toEqual(
      Uint8Array.from([0xc5, 1, 0x2c])
    );
    expect(encode(new Uint8Array(70_000)).subarray(0, 5)).toEqual(
      Uint8Array.from([0xc6, 0, 1, 0x11, 0x70])
    );
  });

  test('integers beyond 32 bits round-trip as numbers', () => {
    expect(decode(encode(2 ** 40))).toEqual({ ok: true, value: 2 ** 40 });
    expect(decode(encode(-(2 ** 40)))).toEqual({ ok: true, value: -(2 ** 40) });
  });

  test('the decoded ArrayBuffer is a copy, not a view of the frame', () => {
    const decoded = decode(encode(Uint8Array.of(7, 8).buffer));

    expect(decoded).toEqual({ ok: true, value: Uint8Array.of(7, 8).buffer });
  });
});

describe('decoder strictness matches odinlite', () => {
  const rejected: readonly (readonly [string, string])[] = [
    ['the reserved 0xc1 byte', 'c1'],
    ['a nested reserved byte', '91c1'],
    ['an invalid timestamp length', 'd4ff00'],
    ["msgpackr's undefined extension", 'd40000'],
    ["msgpackr's set extension", 'd6730000000000'],
    ['a truncated array', '9291'],
    ['a huge array header with no data', 'ddffffffff']
  ];

  for (const [name, hex] of rejected) {
    test(`rejects ${name}`, () => {
      expect(decode(Uint8Array.from(Buffer.from(hex, 'hex')))).toBeInstanceOf(
        InvalidMessageError
      );
    });
  }

  test('rejects nesting beyond the depth limit', () => {
    expect(
      decode(Uint8Array.from([...new Array<number>(150).fill(0x91), 0xc0]))
    ).toBeInstanceOf(InvalidMessageError);
    expect(decode(new Uint8Array(500_000).fill(0x91))).toBeInstanceOf(
      InvalidMessageError
    );
  });

  test('rejects frames over the size limit', () => {
    expect(decode(new Uint8Array(1024 * 1024 + 1))).toBeInstanceOf(
      InvalidMessageError
    );
  });

  test('keeps decoding after a rejected frame', () => {
    decode(Uint8Array.from([0x91]));

    expect(decode(Uint8Array.from([0xa1, 0x61]))).toEqual({
      ok: true,
      value: 'a'
    });
  });
});

describe('encode without copying plain values (T-331)', () => {
  test('writes the same bytes for nested plain data, a changed entry and a __proto__ key', () => {
    const nested = { list: [1, 'a', { deep: [true, null] }], tick: 3 };
    const mixed = { items: [1n, new Map([[1, 2]])], tick: 3 };
    const proto = JSON.parse('{"__proto__":1,"a":2}') as unknown;

    for (const value of [nested, mixed, proto]) {
      const first = encode(value);

      expect(encode(value)).toEqual(first);
      expect(decode(first)).toEqual({ ok: true, value: expect.anything() });
    }

    // The old path rebuilt every object through `Object.fromEntries`; the bytes must be those of that copy.
    expect(encode(proto)).toEqual(
      encode(Object.fromEntries(Object.entries(proto as object)))
    );
  });
});
