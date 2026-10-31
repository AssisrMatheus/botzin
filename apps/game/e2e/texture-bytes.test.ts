import { expect, test } from 'bun:test';

import { textureUploadBytes } from './texture-bytes.ts';

test('counts compressed mip payloads and uncompressed levels once per uploaded allocation', () => {
  expect(
    textureUploadBytes([
      {
        format: 'astc-4x4-unorm',
        height: 8,
        layers: 1,
        levelBytes: { 0: 64, 1: 16, 2: 16, 3: 16 },
        levels: 4,
        width: 8
      },
      {
        format: 'rgba8unorm',
        height: 4,
        layers: 1,
        levelBytes: {},
        levels: 3,
        width: 4
      }
    ])
  ).toEqual({ bytes: 196, formats: ['astc-4x4-unorm'], textures: 2 });
  expect(() =>
    textureUploadBytes([
      {
        format: 'astc-4x4-unorm',
        height: 8,
        layers: 1,
        levelBytes: { 0: 64 },
        levels: 2,
        width: 8
      }
    ])
  ).toThrow();
});
