import { describe, expect, test } from 'bun:test';

import {
  blobKeyUrl,
  blobShapeKeys,
  encodeShapeBlob,
  staticShapeKeys
} from './shape-blob.ts';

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

describe('blobShapeKeys', () => {
  const content = {
    maps: {
      m: {
        interiors: [
          { interior: 'buildings/platform/platform.dif' },
          { interior: 'buildings/platform/platform.dif' }
        ],
        replicators: [{ shape: 'Rocks/Rock1/rock1.dts' }],
        statics: [{ shape: 'scene/a.dts' }]
      },
      plain: { statics: [{ shape: 'scene/a.dts' }] }
    }
  };

  test('lists statics, interiors and replicator shapes once each, in that order', () => {
    expect(blobShapeKeys(content, 'm')).toEqual([
      'scene/a.dts',
      'buildings/platform/platform.dif',
      'Rocks/Rock1/rock1.dts'
    ]);
  });

  test('a map without interiors or replicators lists its statics alone', () => {
    expect(blobShapeKeys(content, 'plain')).toEqual(['scene/a.dts']);
  });

  test('reports a list entry without its file as undefined', () => {
    expect(
      blobShapeKeys({ maps: { m: { interiors: [{}], statics: [] } } }, 'm')
    ).toBeUndefined();
  });

  test('routes a .dif to the interior route and a .dts to the shape route', () => {
    expect(blobKeyUrl('buildings/pier/pier.dif')).toBe(
      '/interiors/buildings/pier/pier.dif'
    );
    expect(blobKeyUrl('scene/a.dts')).toBe('/shapes/a.dts');
    expect(blobKeyUrl('Rocks/Rock1/rock1.dts')).toBe(
      '/shapes/Rocks/Rock1/rock1.dts'
    );
  });
});
