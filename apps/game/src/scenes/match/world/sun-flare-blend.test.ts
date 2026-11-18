// T-217: the sun flare adds in the original's encoded 8-bit framebuffer (`fxSunLight::renderObject` `bin:0x5004e0`,
// `glBlendFunc(GL_SRC_ALPHA, GL_ONE)`, stock `fxSunLight.cc:1785`), not in linear light. The rows are pixels of the port's
// own iceland frame `work/t-217/iceland/snow-real.png` (encoded add) and `work/t-217/iceland-off/snow-real.png` (the lever
// off, a linear add), channel G: `sky` is the pixel before the flare and `src` the flare's term, both solved from those two
// frames (`E = sky + src`, `L = encode(decode(sky) + decode(src))`). The linear add stays near the sky while the byte add
// raises a pink sky to white next to the sun, which is the original's look (`work/t-211/original/frames/snow-real.800.png`:
// cells 42 and 43 of the sky pass the cell rule with the encoded add and fail without it, `work/t-217/score/`).
import { describe, expect, test } from 'bun:test';

import {
  decodeByte,
  encodeLinear
} from '../../../render-kit/stack/sky-ban-blend.ts';
import { encodedFlareAdd } from './sun-flare-blend.ts';

/** What the port's flare did before T-217: the add in linear light. */
const linearFlareAdd = (sky: number, source: number, alpha: number) =>
  encodeLinear(decodeByte(sky) + decodeByte(source) * alpha);

describe('sun flare blend domain (T-217)', () => {
  const rows = [
    // pixel (x, y), sky, flare term, the encoded frame, the linear frame
    { at: [520, 110], encoded: 248, linear: 228, sky: 227, source: 21 },
    { at: [540, 100], encoded: 241, linear: 227, sky: 226.4, source: 14.6 },
    { at: [500, 120], encoded: 246, linear: 227, sky: 226.1, source: 19.9 },
    { at: [600, 110], encoded: 236, linear: 229, sky: 228.7, source: 7.3 }
  ] as const;

  test.each(rows)(
    'pixel $at: the byte add matches the frame, the linear add does not',
    (row) => {
      expect(
        Math.abs(encodedFlareAdd(row.sky, row.source, 1) - row.encoded)
      ).toBeLessThan(1.5);
      expect(
        Math.abs(linearFlareAdd(row.sky, row.source, 1) - row.linear)
      ).toBeLessThan(1.5);
      // The two domains differ by the amount the sky is paler in the original.
      expect(
        encodedFlareAdd(row.sky, row.source, 1) -
          linearFlareAdd(row.sky, row.source, 1)
      ).toBeGreaterThan(5);
    }
  );

  test('clamps at 255 and scales the term by the source alpha', () => {
    expect(encodedFlareAdd(227, 140, 1)).toBe(255);
    expect(encodedFlareAdd(100, 40, 0.5)).toBe(120);
    expect(encodedFlareAdd(100, 40, 0)).toBe(100);
  });
});
