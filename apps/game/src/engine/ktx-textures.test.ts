import { describe, expect, test } from 'bun:test';
import {
  CompressedTexture,
  NoColorSpace,
  SRGBColorSpace,
  Texture
} from 'three/webgpu';

import { applyPackColorSpace, selectedTexture } from './ktx-textures.ts';

describe('KTX2 pack selection', () => {
  test('uses only the explicit compressed or quality fallback path', () => {
    const selection = {
      'data/skies/a.webp': 'data/skies/a.ktx2',
      'data/skies/b.webp': 'data/skies/b.webp'
    };
    expect(selectedTexture(selection, 'data/skies/a.webp')).toBe(
      'data/skies/a.ktx2'
    );
    expect(selectedTexture(selection, 'data/skies/b.webp')).toBe(
      'data/skies/b.webp'
    );
    expect(() =>
      selectedTexture(selection, 'data/skies/missing.webp')
    ).toThrow();
  });
  test('the KTX DFD agrees with the consumer colour space', () => {
    const color = new CompressedTexture([], 4, 4);
    color.colorSpace = SRGBColorSpace;
    expect(() => {
      applyPackColorSpace(color, SRGBColorSpace);
    }).not.toThrow();
    expect(() => {
      applyPackColorSpace(color, NoColorSpace);
    }).toThrow();
    const raw = new CompressedTexture([], 4, 4);
    expect(() => {
      applyPackColorSpace(raw, NoColorSpace);
    }).not.toThrow();
    const fallback = new Texture();
    applyPackColorSpace(fallback, SRGBColorSpace);
    expect(fallback.colorSpace).toBe(SRGBColorSpace);
  });
});
