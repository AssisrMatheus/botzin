import { describe, expect, test } from 'bun:test';

import { AssetParseError, createReader } from './reader.ts';

describe('createReader', () => {
  test('reads little-endian scalars in order', () => {
    const reader = createReader(
      new Uint8Array([1, 0x34, 0x12, 0x78, 0x56, 0x34, 0x12])
    );

    expect(reader.u8()).toBe(1);
    expect(reader.u16()).toBe(0x1234);
    expect(reader.u32()).toBe(0x12345678);
    expect(reader.status()).toBeUndefined();
    expect(reader.remaining()).toBe(0);
  });

  test('a read past the end fails once, sticks and reports the first offset', () => {
    const reader = createReader(new Uint8Array([1, 2]));

    reader.u16();
    reader.u32();
    reader.u8();

    expect(reader.status()).toBeInstanceOf(AssetParseError);
    expect(reader.status()?.code).toBe('truncated');
    expect(reader.status()?.offset).toBe(2);
  });

  test('skipArray rejects a count that cannot fit instead of overflowing', () => {
    const reader = createReader(new Uint8Array(8));

    reader.skipArray(0x7fffffff, 16, 'huge');

    expect(reader.status()?.code).toBe('bad-structure');
  });

  test('length-prefixed names read both prefix widths', () => {
    const reader = createReader(
      new Uint8Array([2, 0x68, 0x69, 3, 0, 0, 0, 0x61, 0x62, 0x63])
    );

    expect(reader.nameU8()).toBe('hi');
    expect(reader.nameS32()).toBe('abc');
  });
});
