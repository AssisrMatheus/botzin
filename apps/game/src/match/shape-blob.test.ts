import { describe, expect, test } from 'bun:test';

import { encodeShapeBlob, staticShapeKeys } from './shape-blob.ts';

describe('encodeShapeBlob', () => {
  test('writes a fixmap of string keys to bin 32 values', () => {
    const blob = encodeShapeBlob(
      new Map([
        ['a.dts', Uint8Array.of(1, 2, 3)],
        ['b', new Uint8Array(0)]
      ])
    );

    expect([...blob]).toEqual([
      0x82,
      0xa5,
      ...new TextEncoder().encode('a.dts'),
      0xc6,
      0,
      0,
      0,
      3,
      1,
      2,
      3,
      0xa1,
      0x62,
      0xc6,
      0,
      0,
      0,
      0
    ]);
  });

  test('switches to map 16 and str 8 headers when needed', () => {
    const entries = Array.from(
      { length: 16 },
      (_, index) =>
        [`${'k'.repeat(32)}${String(index)}`, Uint8Array.of(7)] as const
    );
    const blob = encodeShapeBlob(new Map(entries));

    expect([...blob.subarray(0, 5)]).toEqual([0xde, 0, 16, 0xd9, 33]);
  });
});

describe('staticShapeKeys', () => {
  test('lists each shape once, in file order', () => {
    const content = {
      maps: {
        world_1: {
          statics: [{ shape: 'b' }, { shape: 'a' }, { shape: 'b' }]
        }
      }
    };

    expect(staticShapeKeys(content, 'world_1')).toEqual(['b', 'a']);
  });

  test('reports malformed content as undefined', () => {
    expect(staticShapeKeys({}, 'world_1')).toBeUndefined();
    expect(
      staticShapeKeys({ maps: { m: { statics: [{ shape: 3 }] } } }, 'm')
    ).toBeUndefined();
  });
});
