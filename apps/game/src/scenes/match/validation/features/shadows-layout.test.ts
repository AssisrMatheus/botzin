// T-454: the `shadows` feature scene's predicted shadow, which places the frame check's probes.
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
import { describe, expect, test } from 'bun:test';

import {
  COLUMN_HEIGHT,
  edgeGrain,
  groundHeight,
  lumaPercentile,
  probePoints,
  shadowOnGround
} from './shadows-layout.ts';

/** The unit vector toward a sun at `elevation` degrees whose light travels toward +x. */
const toSunAt = (elevation: number) => {
  const radians = (elevation * Math.PI) / 180;

  return [-Math.cos(radians), 0, Math.sin(radians)] as const;
};

describe('the shadows scene layout', () => {
  test('on flat ground a top at height h casts h / tan(elevation) away from the sun', () => {
    const tip = shadowOnGround([0, -10, 8], toSunAt(15));

    expect(tip).toBeDefined();
    expect(tip?.[0] ?? 0).toBeCloseTo(8 / Math.tan((15 * Math.PI) / 180), 1);
    expect(tip?.[1]).toBeCloseTo(-10, 6);
    expect(tip?.[2]).toBe(0);
  });

  test('a sun on the horizon casts nothing', () => {
    expect(shadowOnGround([0, 0, 8], [-1, 0, 0])).toBeUndefined();
  });

  test('the mound rises to its height at its centre and is flat beyond its radius', () => {
    expect(groundHeight(-22, 22)).toBeCloseTo(5, 9);
    expect(groundHeight(-22, 32)).toBe(0);
    expect(groundHeight(0, 0)).toBe(0);
  });

  test('the inside probe lies on the column shadow; the outside probe 4 m beside it on the ground', () => {
    const probes = probePoints(toSunAt(15));

    if (probes === undefined) throw new Error('no probes');

    const length = COLUMN_HEIGHT / Math.tan((15 * Math.PI) / 180);

    expect(probes.inside[0]).toBeCloseTo(0.45 * length, 1);
    expect(probes.inside[1]).toBeCloseTo(0, 6);
    expect(
      Math.hypot(
        probes.outside[0] - probes.inside[0],
        probes.outside[1] - probes.inside[1]
      )
    ).toBeCloseTo(4, 6);
    expect(probes.outside[2]).toBe(
      groundHeight(probes.outside[0], probes.outside[1])
    );
  });
});

// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
describe('the shadow edge grain (T-454 wave-B fix: the check that catches the per-pixel rotated disc)', () => {
  /** A 200 x 100 RGBA frame of a diagonal shadow edge, 20 pixels wide, from 30 to 230; `noise` adds a fixed dither. */
  const edgeFrame = (noise: (x: number, y: number) => number) => {
    const width = 200;
    const height = 100;
    const pixels = new Uint8Array(width * height * 4);

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const ramp = Math.min(1, Math.max(0, (x - y - 40) / 20));
        const value = Math.round(
          Math.min(
            255,
            Math.max(
              0,
              30 + 200 * ramp + noise(x, y) * 200 * ramp * (1 - ramp) * 4
            )
          )
        );
        const at = (y * width + x) * 4;

        pixels[at] = value;
        pixels[at + 1] = value;
        pixels[at + 2] = value;
        pixels[at + 3] = 255;
      }
    }

    return { height, pixels, width };
  };
  const box = { x0: 0, x1: 200, y0: 0, y1: 100 };

  test('a smooth ramp has almost no grain; a fixed per-pixel dither of the edge has several percent', () => {
    const smooth = edgeFrame(() => 0);
    // Interleaved gradient noise (Jimenez 2014), centred: the rotation noise of r187's PCF filter.
    const dithered = edgeFrame((x, y) => {
      const value = 52.9829189 * ((0.06711056 * x + 0.00583715 * y) % 1);

      return (value % 1) - 0.5;
    });
    const calm = edgeGrain(smooth.pixels, smooth.width, box, 230, 30);
    const grainy = edgeGrain(dithered.pixels, dithered.width, box, 230, 30);

    expect(calm.pixels).toBeGreaterThan(1000);
    expect(calm.grain ?? 1).toBeLessThan(0.01);
    expect(grainy.grain ?? 0).toBeGreaterThan(0.03);
  });

  test('no band pixels (a flat frame) gives no grain', () => {
    expect(
      edgeGrain(
        edgeFrame(() => 0).pixels,
        200,
        { x0: 0, x1: 20, y0: 0, y1: 20 },
        230,
        30
      ).grain
    ).toBeNull();
  });
});

describe('the contact patch luma range', () => {
  test('reads the percentiles of a half-dark, half-lit patch', () => {
    const width = 20;
    const pixels = new Uint8Array(width * 10 * 4);

    for (let index = 0; index < width * 10; index += 1) {
      const value = index % width < 10 ? 20 : 200;

      pixels.set([value, value, value, 255], index * 4);
    }

    const box = { x0: 0, x1: width, y0: 0, y1: 10 };

    expect(lumaPercentile(pixels, width, box, 0.05)).toBe(20);
    expect(lumaPercentile(pixels, width, box, 0.95)).toBe(200);
  });

  test('an empty box gives 0', () => {
    expect(
      lumaPercentile(new Uint8Array(16), 2, { x0: 0, x1: 0, y0: 0, y1: 0 }, 0.5)
    ).toBe(0);
  });
});
