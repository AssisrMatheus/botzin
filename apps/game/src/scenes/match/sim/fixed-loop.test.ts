import { describe, expect, test } from 'bun:test';

import { createFixedLoop, MAX_TICKS_PER_FRAME } from './fixed-loop.ts';

describe('createFixedLoop', () => {
  test('turns frame time into whole ticks and keeps the remainder as alpha', () => {
    const loop = createFixedLoop(32);

    expect(loop.advance(16)).toEqual({ alpha: 0.5, ticks: 0 });
    expect(loop.advance(16)).toEqual({ alpha: 0, ticks: 1 });
    expect(loop.advance(80)).toEqual({ alpha: 0.5, ticks: 2 });
  });

  test('the same total time gives the same ticks however it is sliced', () => {
    const coarse = createFixedLoop(32, 100);
    const fine = createFixedLoop(32, 100);
    const ticks = coarse.advance(320).ticks;
    let fineTicks = 0;

    for (let frame = 0; frame < 320; frame += 1) {
      fineTicks += fine.advance(1).ticks;
    }

    expect(fineTicks).toBe(ticks);
    expect(ticks).toBe(10);
  });

  test('a long stall is capped instead of replayed', () => {
    const loop = createFixedLoop(32, 8);

    expect(loop.advance(60_000)).toEqual({ alpha: 0, ticks: 8 });
    expect(MAX_TICKS_PER_FRAME * 32).toBeGreaterThan(250 + 32);
  });

  test('a frame between the cap and twice the cap is capped too', () => {
    expect(createFixedLoop(32, 8).advance(300)).toEqual({ alpha: 0, ticks: 8 });
  });

  test('negative time is ignored', () => {
    expect(createFixedLoop(32).advance(-5)).toEqual({ alpha: 0, ticks: 0 });
  });
});
