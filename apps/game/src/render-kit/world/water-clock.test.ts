import { describe, expect, test } from 'bun:test';

import { animationSeconds } from './water-clock.ts';

describe('animationSeconds', () => {
  test('a manual clock ignores the wall clock: same fed time, same seconds', () => {
    const first = animationSeconds(1500, true, 9000);
    const second = animationSeconds(1500, true, 31_234);

    expect(first).toBe(1.5);
    expect(second).toBe(first);
  });

  test('a manual clock moves only with the fed time', () => {
    expect(animationSeconds(0, true, 5000)).toBe(0);
    expect(animationSeconds(2000, true, 5000)).toBe(2);
  });

  test('a running clock follows the frame timestamp', () => {
    expect(animationSeconds(10, false, 4000)).toBe(4);
  });
});
