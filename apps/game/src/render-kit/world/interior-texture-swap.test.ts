// spec: docs/modern-rendering/quality-tiers.md#texture-quality
import { expect, test } from 'bun:test';
import {
  CompressedTexture,
  DataTexture,
  LinearMipmapLinearFilter,
  NoColorSpace,
  SRGBColorSpace
} from 'three/webgpu';

import {
  isTextureSwapping,
  replaceTexturePixels
} from '../../engine/textures/live-textures.ts';
import { rawBaseTexture } from './interior-materials.ts';

test("an interior's byte-domain copy follows its base texture and survives the swap", () => {
  const map = new DataTexture(new Uint8Array(64), 4, 4);
  map.colorSpace = SRGBColorSpace;
  map.minFilter = LinearMipmapLinearFilter;
  const raw = rawBaseTexture(map);
  let freedForGood = false;
  raw.addEventListener('dispose', () => {
    if (!isTextureSwapping(raw)) freedForGood = true;
  });
  const tier = new CompressedTexture(
    [{ data: new Uint8Array(16), height: 4, width: 4 }],
    4,
    4
  );
  replaceTexturePixels(map, tier);
  expect(freedForGood).toBe(false);
  expect(rawBaseTexture(map)).toBe(raw);
  expect(raw.source).toBe(tier.source);
  expect(raw.colorSpace).toBe(NoColorSpace);
  map.dispose();
  expect(freedForGood).toBe(true);
});
