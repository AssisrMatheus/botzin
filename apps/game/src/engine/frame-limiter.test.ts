// spec: docs/modern-rendering/dynamic-resolution.md#frame-cap-as-built-t-456
import { describe, expect, test } from 'bun:test';

import { createFrameLimiter } from './frame-limiter.ts';
import { createLoop, FRAME_DELTA_S } from './loop.ts';

/** Animation-frame times at `hz` for `seconds`, with a little jitter as browsers deliver them. */
const vsync = (hz: number, seconds: number) =>
  Array.from(
    { length: Math.round(hz * seconds) },
    (_, index) => (index * 1000) / hz + (index % 3 === 0 ? 0.3 : -0.2)
  );

/** A fixed 32 ms step accumulator, as a scene's simulation runs over the loop's deltas; counts the ticks. */
const fixedTicks = (deltasS: readonly number[]) => {
  let accumulator = 0;
  let ticks = 0;

  for (const delta of deltasS) {
    accumulator += delta * 1000;
    while (accumulator >= 32) {
      accumulator -= 32;
      ticks += 1;
    }
  }

  return ticks;
};

/** Runs a loop over frame times with an optional cap; returns the deltas it delivered. */
const deliver = (times: readonly number[], cap: null | number) => {
  let callback: ((timeMs: number) => void) | null = null;
  const loop = createLoop({
    /** Holds the callback the test fires. */
    schedule: (next) => {
      callback = next;
    }
  });
  const deltas: number[] = [];

  loop.setActive((info) => deltas.push(info.time[FRAME_DELTA_S] ?? 0));
  loop.setFrameCap(cap);
  loop.start();
  for (const time of times)
    (callback as ((timeMs: number) => void) | null)?.(time);
  loop.dispose();

  return deltas;
};

describe('the frame cap (Limit fps, Target fps)', () => {
  test('off: every callback draws', () => {
    const limiter = createFrameLimiter();

    expect(vsync(144, 1).every((time) => limiter.shouldDraw(time))).toBe(true);
    expect(limiter.fps()).toBe(0);
  });

  test('60 on a 144 Hz display delivers 60 frames a second on average', () => {
    const deltas = deliver(vsync(144, 10), 60);

    expect(deltas.length).toBeGreaterThanOrEqual(598);
    expect(deltas.length).toBeLessThanOrEqual(602);
  });

  test('a cap equal to the refresh rate drops nothing; 30 on 60 Hz draws every other frame', () => {
    expect(deliver(vsync(60, 5), 60).length).toBe(300);
    expect(deliver(vsync(60, 5), 30).length).toBe(150);
  });

  test('the cap never changes the simulation tick rate: the deltas cover the same time', () => {
    const times = vsync(144, 10);
    const free = deliver(times, null);
    const capped = deliver(times, 60);
    /** The sum of the deltas. */
    const sum = (values: readonly number[]) =>
      values.reduce((total, value) => total + value, 0);

    // The delivered time differs by less than one cap interval (the frames after the last delivered one).
    expect(Math.abs(sum(free) - sum(capped))).toBeLessThan(1 / 60);
    expect(Math.abs(fixedTicks(free) - fixedTicks(capped))).toBeLessThanOrEqual(
      1
    );
  });

  test('after a stall the schedule restarts from now instead of drawing a burst', () => {
    const limiter = createFrameLimiter();

    limiter.set(60);
    expect(limiter.shouldDraw(0)).toBe(true);
    expect(limiter.shouldDraw(1000)).toBe(true);
    expect(limiter.shouldDraw(1007)).toBe(false);
    expect(limiter.shouldDraw(1016.7)).toBe(true);
  });
});
