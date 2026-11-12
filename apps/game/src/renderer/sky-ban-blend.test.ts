// T-245: the original's ban blend on encoded bytes, pinned at seven pixels of the Islands south-sea capture
// (`work/t-229/Islands/frames/south-sea.png`, 1024x768, camera `cameras.md`). Each row's sky texel and alpha come from
// `work/t-245/ban_pixels.py`: the ray through the pixel, its hit on the ban facets of `Sky::calcBans` (`bin:0x60fa70`,
// alpha 1 - t from 255 at the horizon to 0 at height 60) and the bilinear texel of `sky_01.png` at the box face; `fog` is
// `mRealFogColor` of `Islands.mis:36` (0.2 0.7 1.0 = 51, 179, 255). `original` is the captured pixel.
import { describe, expect, test } from 'bun:test';

import { encodedBanBlend, linearBanBlend } from './sky-ban-blend.ts';

const FOG = [51, 179, 255] as const;

const rows = [
  {
    alpha: 0.2557,
    original: [202, 234, 248],
    pixel: '900,330',
    sky: [255, 254.5, 247.5]
  },
  {
    alpha: 0.4776,
    original: [158, 219, 251],
    pixel: '900,346',
    sky: [255, 255, 250.5]
  },
  {
    alpha: 0.6444,
    original: [124, 206, 253],
    pixel: '900,358',
    sky: [255, 255, 251]
  },
  {
    alpha: 0.3333,
    original: [187, 228, 249],
    pixel: '512,346',
    sky: [255, 252.5, 247.5]
  },
  {
    alpha: 0.546,
    original: [144, 213, 252],
    pixel: '512,358',
    sky: [255, 254.8, 250]
  },
  {
    alpha: 0.2795,
    original: [198, 232, 248],
    pixel: '700,340',
    sky: [255, 253, 247]
  },
  {
    alpha: 0.4491,
    original: [165, 219, 245],
    pixel: '300,350',
    sky: [255, 252.5, 235.8]
  }
] as const;

describe('sky ban blend (T-245)', () => {
  for (const row of rows) {
    test(`pixel ${row.pixel}: the encoded blend is the original's, the linear one is not`, () => {
      for (let channel = 0; channel < 3; channel += 1) {
        const sky = row.sky[channel] ?? 0;
        const fog = FOG[channel] ?? 0;
        const original = row.original[channel] ?? 0;

        expect(
          Math.abs(encodedBanBlend(sky, fog, row.alpha) - original)
        ).toBeLessThanOrEqual(2);
      }

      // Red carries the difference: the fog's red is far from the sky's.
      expect(
        Math.abs(
          linearBanBlend(row.sky[0], FOG[0], row.alpha) - row.original[0]
        )
      ).toBeGreaterThan(15);
    });
  }

  test('alpha 0 keeps the sky and alpha 1 is the fog colour in both domains', () => {
    expect(encodedBanBlend(200, 51, 0)).toBe(200);
    expect(encodedBanBlend(200, 51, 1)).toBe(51);
    expect(linearBanBlend(200, 51, 0)).toBeCloseTo(200, 6);
    expect(linearBanBlend(200, 51, 1)).toBeCloseTo(51, 6);
  });
});
