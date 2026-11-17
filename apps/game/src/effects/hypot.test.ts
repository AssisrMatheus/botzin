import { expect, test } from 'bun:test';

import { hypot3 } from './hypot.ts';

/**
 * `Math.hypot(x, y, z)` as V8 (the browser's engine) returns it, taken from node 24 (`work/t-328/hypot/h.mjs` also compared two
 * million random vectors: 0 differences). The test runs under Bun, whose `Math.hypot` differs in the last bit, so it holds the
 * V8 values instead of calling it.
 */
const V8: readonly (readonly [number, number, number, number])[] = [
  [1, 2, 3, 3.741_657_386_773_941],
  [0.1, 0.2, 0.3, 0.374_165_738_677_394_17],
  [123.456, -78.9, 0.001, 146.514_824_973_447_67],
  [3, 4, 0, 5],
  [0.000_01, 0.000_02, -0.000_03, 0.000_037_416_573_867_739_416],
  [17.25, -0.5, 9.75, 19.821_074_642_914_798],
  [0.3, 0.7, 0.11, 0.769_480_344_128_425_4]
];

test('hypot3 returns the values V8 gives Math.hypot', () => {
  for (const [x, y, z, want] of V8) {
    expect(hypot3(x, y, z)).toBe(want);
  }
});

test('hypot3 handles zero, infinite and NaN input as Math.hypot does', () => {
  expect(hypot3(0, 0, 0)).toBe(0);
  expect(hypot3(Infinity, Number.NaN, 1)).toBe(Infinity);
  expect(hypot3(Number.NaN, 1, 2)).toBeNaN();
});
