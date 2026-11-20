// T-454: the `shadows` feature scene's predicted shadow, which places the frame check's probes.
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
import { describe, expect, test } from 'bun:test';

import {
  COLUMN_HEIGHT,
  groundHeight,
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
