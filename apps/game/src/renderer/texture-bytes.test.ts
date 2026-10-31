import { describe, expect, test } from 'bun:test';

import {
  textureFormatBytes,
  textureUploadBytes
} from '../../e2e/texture-bytes.ts';

// Expected values are the WebGPU spec's texel block copy footprints
// (https://www.w3.org/TR/webgpu/#texture-format-caps): block size in texels and bytes per block.

/** Builds a single-layer upload record. */
const upload = (
  format: string,
  width: number,
  height: number,
  levels: number,
  levelBytes: Record<string, number> = {}
) => ({ format, height, layers: 1, levelBytes, levels, width });

describe('BC formats', () => {
  test.each([
    ['bc1-rgba-unorm', 8],
    ['bc1-rgba-unorm-srgb', 8],
    ['bc2-rgba-unorm', 16],
    ['bc3-rgba-unorm-srgb', 16],
    ['bc4-r-unorm', 8],
    ['bc4-r-snorm', 8],
    ['bc5-rg-unorm', 16],
    ['bc6h-rgb-ufloat', 16],
    ['bc7-rgba-unorm', 16],
    ['bc7-rgba-unorm-srgb', 16]
  ])('%s uses %d bytes per 4x4 block', (format, blockBytes) => {
    expect(textureFormatBytes(format, 8, 8, 1)).toBe(4 * blockBytes);
    // 8x8, 4x4, 2x2, 1x1: 4 + 1 + 1 + 1 blocks.
    expect(textureFormatBytes(format, 8, 8, 4)).toBe(7 * blockBytes);
  });

  test('counts a bc7 srgb mip chain that previously threw', () => {
    expect(
      textureUploadBytes([
        upload('bc7-rgba-unorm-srgb', 256, 256, 9, {
          0: 65_536,
          1: 16_384,
          2: 4096,
          3: 1024,
          4: 256,
          5: 64,
          6: 16,
          7: 16,
          8: 16
        })
      ])
    ).toEqual({
      bytes: 87_408,
      formats: ['bc7-rgba-unorm-srgb'],
      textures: 1
    });
  });
});

describe('ETC2 and EAC formats', () => {
  test.each([
    ['etc2-rgb8unorm', 8],
    ['etc2-rgb8unorm-srgb', 8],
    ['etc2-rgb8a1unorm', 8],
    ['etc2-rgb8a1unorm-srgb', 8],
    ['etc2-rgba8unorm', 16],
    ['etc2-rgba8unorm-srgb', 16],
    ['eac-r11unorm', 8],
    ['eac-r11snorm', 8],
    ['eac-rg11unorm', 16],
    ['eac-rg11snorm', 16]
  ])('%s uses %d bytes per 4x4 block', (format, blockBytes) => {
    expect(textureFormatBytes(format, 16, 8, 1)).toBe(8 * blockBytes);
    // 16x8, 8x4, 4x2, 2x1, 1x1: 8 + 2 + 1 + 1 + 1 blocks.
    expect(textureFormatBytes(format, 16, 8, 5)).toBe(13 * blockBytes);
  });
});

describe('ASTC formats', () => {
  test.each([
    ['4x4', 4, 4],
    ['5x4', 5, 4],
    ['5x5', 5, 5],
    ['6x5', 6, 5],
    ['6x6', 6, 6],
    ['8x5', 8, 5],
    ['8x6', 8, 6],
    ['8x8', 8, 8],
    ['10x5', 10, 5],
    ['10x6', 10, 6],
    ['10x8', 10, 8],
    ['10x10', 10, 10],
    ['12x10', 12, 10],
    ['12x12', 12, 12]
  ])(
    'astc-%s is a %dx%d block of 16 bytes',
    (size, blockWidth, blockHeight) => {
      for (const suffix of ['unorm', 'unorm-srgb']) {
        const format = `astc-${size}-${suffix}`;
        expect(textureFormatBytes(format, 64, 64, 1)).toBe(
          Math.ceil(64 / blockWidth) * Math.ceil(64 / blockHeight) * 16
        );
      }
    }
  );

  test('sums a partial-block mip chain', () => {
    // 30x20 with 8x6 blocks: 4x4 + 2x2 (15x10) + 1x1 (7x5) + 1x1 (3x2) + 1x1 (1x1) blocks.
    expect(textureFormatBytes('astc-8x6-unorm', 30, 20, 5)).toBe(
      (16 + 4 + 1 + 1 + 1) * 16
    );
  });
});

describe('uncompressed formats', () => {
  test.each([
    ['r8unorm', 1],
    ['rg8unorm', 2],
    ['rgba8unorm', 4],
    ['rgba8unorm-srgb', 4],
    ['bgra8unorm', 4],
    ['rg16float', 4],
    ['rgba16float', 8],
    ['rgba32float', 16]
  ])('%s uses %d bytes per texel through the mip chain', (format, texel) => {
    // 4x4, 2x2, 1x1: 21 texels.
    expect(textureFormatBytes(format, 4, 4, 3)).toBe(21 * texel);
    expect(textureUploadBytes([upload(format, 4, 4, 3)]).bytes).toBe(
      21 * texel
    );
  });
});

describe('failures', () => {
  test('throws for an unknown format', () => {
    expect(() => textureFormatBytes('pvrtc-rgba', 4, 4, 1)).toThrow(
      'unrecognised uploaded texture format'
    );
  });

  test('throws for an incomplete or short compressed upload', () => {
    expect(() =>
      textureUploadBytes([upload('bc1-rgba-unorm', 8, 8, 2, { 0: 32 })])
    ).toThrow('incomplete');
    expect(() =>
      textureUploadBytes([upload('bc1-rgba-unorm', 8, 8, 2, { 0: 16, 1: 8 })])
    ).toThrow('short');
  });
});
