// T-231: the flare's three blend modes (`fxSunLight::renderObject`, the switch at `bin:0x500660` on `fxSunLight + 0x2b0`):
// mode 0 `glBlendFunc(0x302, 1)` = `GL_SRC_ALPHA, GL_ONE` (`bin:0x50068a`), mode 1 `(0x302, 0x303)` = `GL_SRC_ALPHA,
// GL_ONE_MINUS_SRC_ALPHA` (`bin:0x5007b0`), mode 2 `(1, 1)` = `GL_ONE, GL_ONE` (`bin:0x5007a7`); any other value takes mode 0
// after printing "Invalid Blend Mode Selected". deadcolony's `fxSunLight(SkyGlobe3)` sets `BlendMode 2` (`deadcolony.mis:280-336`),
// with colour `1 .9 .8`; its flare texture has no alpha that matters under mode 2.
import { describe, expect, test } from 'bun:test';

import {
  encodedFlareAdd,
  encodedFlareBlend,
  flareBlendMode,
  flareFactors
} from './sun-flare-blend.ts';

describe('fxSunLight BlendMode (bin:0x500660)', () => {
  test('0, 1 and 2 are drawn as themselves and anything else as 0', () => {
    expect([0, 1, 2].map(flareBlendMode)).toEqual([0, 1, 2]);
    expect([3, -1, 7].map(flareBlendMode)).toEqual([0, 0, 0]);
  });

  test('the factors are the glBlendFunc arguments', () => {
    expect(flareFactors(0, 0.25)).toEqual({ dst: 1, src: 0.25 });
    expect(flareFactors(1, 0.25)).toEqual({ dst: 0.75, src: 0.25 });
    expect(flareFactors(2, 0.25)).toEqual({ dst: 1, src: 1 });
  });

  test('mode 0 is the byte add T-217 pinned', () => {
    expect(encodedFlareBlend(0, 227, 21, 1)).toBe(encodedFlareAdd(227, 21, 1));
    expect(encodedFlareBlend(0, 100, 40, 0.5)).toBe(120);
  });

  test('mode 2 adds the whole source and clamps at 255, whatever the texture alpha', () => {
    // A texel of 200 through the flare colour (1, .9, .8) is (200, 180, 160): over a sky of 100 the red and green saturate.
    expect(encodedFlareBlend(2, 100, 200 * 1, 0.1)).toBe(255);
    expect(encodedFlareBlend(2, 100, 200 * 0.9, 0.1)).toBe(255);
    expect(encodedFlareBlend(2, 100, 50 * 0.8, 0.1)).toBe(140);
    expect(encodedFlareBlend(2, 100, 50 * 0.8, 1)).toBe(140);
  });

  test('mode 1 mixes the source over the destination by its alpha', () => {
    expect(encodedFlareBlend(1, 100, 200, 0.5)).toBe(150);
    expect(encodedFlareBlend(1, 100, 200, 0)).toBe(100);
    expect(encodedFlareBlend(1, 100, 200, 1)).toBe(200);
  });
});
