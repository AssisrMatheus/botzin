import { describe, expect, test } from 'bun:test';

import { LAP_SECONDS, lapAt, ORBIT, positionAt } from './demo-motion.ts';

describe('demo motion', () => {
  test('starts on the orbit and returns after one lap', () => {
    const [x0, y0, z0] = positionAt(0, 40);
    const [x1, , z1] = positionAt(LAP_SECONDS, 40);

    expect(x0).toBe(ORBIT.x + ORBIT.radius);
    expect(y0).toBe(40);
    expect(z0).toBe(ORBIT.z);
    expect(x1).toBeCloseTo(x0, 6);
    expect(z1).toBeCloseTo(z0, 6);
  });

  test('is on the opposite side after half a lap', () => {
    const [x] = positionAt(LAP_SECONDS / 2, 0);

    expect(x).toBeCloseTo(ORBIT.x - ORBIT.radius, 6);
  });

  test('counts whole laps', () => {
    expect(lapAt(LAP_SECONDS - 0.001)).toBe(0);
    expect(lapAt(LAP_SECONDS)).toBe(1);
  });
});
