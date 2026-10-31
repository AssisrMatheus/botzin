import { describe, expect, test } from 'bun:test';

import { blendPose, lerp, lerpAngle, toScene } from './interpolation.ts';

describe('interpolation', () => {
  test('lerp is exact at both ends and linear between', () => {
    expect(lerp(2, 10, 0)).toBe(2);
    expect(lerp(2, 10, 1)).toBe(10);
    expect(lerp(2, 10, 0.25)).toBe(4);
  });

  test('a heading takes the short arc across the +-pi seam', () => {
    const half = lerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);

    expect(Math.abs(Math.abs(half) - Math.PI)).toBeLessThan(1e-9);
    expect(lerpAngle(0.2, 0.6, 0.5)).toBeCloseTo(0.4, 12);
    expect(lerpAngle(0, Math.PI * 2, 0.5)).toBeCloseTo(0, 12);
  });

  test('a pose is blended per component', () => {
    const pose = blendPose(
      { pitch: 0, position: [0, 0, 0], yaw: 0 },
      { pitch: 1, position: [10, 20, 30], yaw: 0.5 },
      0.5
    );

    expect(pose).toEqual({ pitch: 0.5, position: [5, 10, 15], yaw: 0.25 });
  });

  test('Torque (x, y, z) maps to scene (x, z, -y)', () => {
    expect(toScene([1, 2, 3])).toEqual([1, 3, -2]);
  });
});
