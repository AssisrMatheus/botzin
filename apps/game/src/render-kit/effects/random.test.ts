// T-150: the stock `MRandomLCG` (`mRandom.cc`): multiplier 16807 modulo 2^31 - 1.
import { describe, expect, test } from 'bun:test';

import { createRandom } from './random.ts';

describe('the effects generator', () => {
  test('from seed 1 it gives 16807, then 16807 squared (below the modulus), then the Schrage step', () => {
    const random = createRandom(1);

    expect(random.randI()).toBe(16_807);
    expect(random.randI()).toBe(282_475_249);
    expect(random.randI()).toBe(1_622_650_073);
  });

  test('randF is in 0..1, randIn includes both ends, and a reset replays', () => {
    const random = createRandom(1);
    const seen = new Set<number>();

    for (let index = 0; index < 400; index += 1) {
      seen.add(random.randIn(-2, 2));
      const value = random.randF();

      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([-2, -1, 0, 1, 2]);
    random.reset();
    expect(random.randI()).toBe(16_807);
  });

  test('the state is read back and put back with reset, so a consumer can be undone (the warm-up stage)', () => {
    const random = createRandom(1);

    random.randI();
    const saved = random.state();
    const next = random.randI();

    random.randI();
    random.reset(saved);
    expect(random.randI()).toBe(next);
  });
});
