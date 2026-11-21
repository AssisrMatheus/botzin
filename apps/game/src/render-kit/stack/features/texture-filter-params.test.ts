// spec: docs/modern-rendering/quality-tiers.md#texture-filtering-and-view-distance-as-built-t-465
import { describe, expect, test } from 'bun:test';

import {
  CLASSIC_TEXTURE_FILTER,
  FILTERS,
  isFilterable,
  modernFilterOf,
  textureFilterSetupOf
} from './texture-filter-params.ts';

describe('texture filtering (T-465)', () => {
  test('classic and unknown parameters change nothing', () => {
    expect(textureFilterSetupOf({})).toBe(CLASSIC_TEXTURE_FILTER);
    expect(
      textureFilterSetupOf({
        'textures.anisotropy': 1,
        'textures.filter': 'classic'
      })
    ).toBe(CLASSIC_TEXTURE_FILTER);
  });

  test('each level reads its anisotropy, capped by the device', () => {
    const ultra = textureFilterSetupOf({
      'textures.anisotropy': 16,
      'textures.filter': 'trilinear'
    });

    expect(ultra).toEqual({ anisotropy: 16, filter: 'trilinear' });
    expect(modernFilterOf(ultra, 8).anisotropy).toBe(8);
    expect(modernFilterOf(ultra, 16)).toEqual({
      anisotropy: 16,
      magFilter: FILTERS.linear,
      minFilter: FILTERS.linearMipmapLinear
    });
  });

  test('only mipmapped, linear, sampled images are world textures', () => {
    const base = {
      anisotropy: 1,
      magFilter: FILTERS.linear,
      minFilter: FILTERS.linearMipmapNearest
    };

    expect(isFilterable(base)).toBe(true);
    expect(isFilterable({ ...base, minFilter: FILTERS.linear })).toBe(false);
    expect(isFilterable({ ...base, magFilter: 1003 })).toBe(false);
    expect(isFilterable({ ...base, isRenderTargetTexture: true })).toBe(false);
    expect(isFilterable({ ...base, isDepthTexture: true })).toBe(false);
  });
});
