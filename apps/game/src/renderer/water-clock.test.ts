import { describe, expect, test } from 'bun:test';

import { animationSeconds } from './water-clock.ts';

describe('animationSeconds', () => {
  test('a manual clock ignores the wall clock: same fed time, same seconds', () => {
    const first = animationSeconds({
      fedMs: 1500,
      manualClock: true,
      wallMs: 9000
    });
    const second = animationSeconds({
      fedMs: 1500,
      manualClock: true,
      wallMs: 31_234
    });

    expect(first).toBe(1.5);
    expect(second).toBe(first);
  });

  test('a manual clock moves only with the fed time', () => {
    expect(
      animationSeconds({ fedMs: 0, manualClock: true, wallMs: 5000 })
    ).toBe(0);
    expect(
      animationSeconds({ fedMs: 2000, manualClock: true, wallMs: 5000 })
    ).toBe(2);
  });

  test('a running clock follows the frame timestamp', () => {
    expect(
      animationSeconds({ fedMs: 10, manualClock: false, wallMs: 4000 })
    ).toBe(4);
  });
});
