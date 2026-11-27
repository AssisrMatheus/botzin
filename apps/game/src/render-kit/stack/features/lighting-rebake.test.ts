// The scheduler against lighting-rebakes.md's oracle 1 (fake clock, fake chunks) and oracle 2 (registry completeness).
// spec: docs/modern-rendering/lighting-rebakes.md#oracle-additions
import { describe, expect, test } from 'bun:test';

import {
  createRebakeScheduler,
  DEFAULT_REBAKE_TUNING,
  LIGHTING_DEPENDENTS,
  LightingInput,
  type RebakeEntry,
  type RebakeTuning
} from './lighting-rebake.ts';

/** A clock the test advances. */
const clock = () => {
  let ms = 0;

  return {
    /** Moves the clock on. */
    advance: (by: number) => {
      ms += by;
    },
    /** The clock now, ms. */
    now: () => ms
  };
};

/** A fake entry that records what ran. */
const fakeEntry = (id: string, chunks: number, calls: string[]) =>
  ({
    /** Keeps what is shown as the previous value. */
    beginBlend: () => calls.push(`${id}:begin`),
    /** Shows the blend at parameter `t`. */
    blend: (t: number) => {
      if (t === 1) calls.push(`${id}:shown`);
    },
    /** The chunk count of a bake. */
    chunks: () => chunks,
    id,
    /** Runs one chunk. */
    runChunk: (index: number) => calls.push(`${id}:chunk${String(index)}`),
    /** Stages the entry's new value. */
    stage: () => calls.push(`${id}:stage`)
  }) satisfies RebakeEntry;

/** A scheduler with `tuning` over the fake clock, with the two entries T-458 builds. */
const setup = (tuning: Partial<RebakeTuning> = {}, chunks = 64) => {
  const time = clock();
  const calls: string[] = [];
  const live = { ...DEFAULT_REBAKE_TUNING, ...tuning };
  const scheduler = createRebakeScheduler({ now: time.now, tuning: live });

  scheduler.register(fakeEntry('static-sun-shadow', chunks, calls));
  scheduler.register(fakeEntry('sky-ambient', 0, calls));

  /** Runs `count` frames of `ms` each. */
  const frames = (count: number, ms = 16) => {
    for (let index = 0; index < count; index += 1) {
      time.advance(ms);
      scheduler.frame();
    }
  };

  return { calls, frames, scheduler, time };
};

describe('rebake scheduler (lighting-rebakes.md oracle 1)', () => {
  test('a burst of 100 lever events within maxWaitMs starts at most two bakes', () => {
    const { frames, scheduler } = setup();

    for (let index = 0; index < 100; index += 1) {
      scheduler.event(LightingInput.Sun);
      frames(1, 4);
    }
    frames(400);
    expect(scheduler.describe().bakesStarted).toBeLessThanOrEqual(2);
    expect(scheduler.describe().bakesCompleted).toBeGreaterThanOrEqual(1);
    expect(scheduler.state()).toBe('idle');
  });

  test('an event at 30% of a bake cancels it; one at 70% does not', () => {
    for (const [share, cancelled] of [
      [0.3, 1],
      [0.7, 0]
    ] as const) {
      // One chunk per frame (budget equal to the default estimate), a long latency so the budget is not raised.
      const { frames, scheduler } = setup(
        { frameBudgetMs: 0.25, maxLatencyMs: 5000 },
        100
      );

      scheduler.event(LightingInput.Sun);
      frames(10, 16);
      expect(scheduler.state()).toBe('baking');
      while (scheduler.describe().done < share * 100) frames(1, 16);
      scheduler.event(LightingInput.Sun);
      expect(scheduler.describe().bakesCancelled).toBe(cancelled);
      frames(600, 16);
      expect(scheduler.describe().bakesCompleted).toBe(cancelled === 1 ? 1 : 2);
    }
  });

  test('events every debounceMs / 2 still complete a bake every maxWaitMs plus one bake time', () => {
    const { frames, scheduler, time } = setup({ blendMs: 0 }, 16);
    const until = 5000;

    while (time.now() < until) {
      scheduler.event(LightingInput.Sun);
      frames(1, DEFAULT_REBAKE_TUNING.debounceMs / 2);
    }

    // Each cycle: maxWaitMs of debounce, then a bake that the 50% rule lets finish; events keep arriving throughout.
    const cycle =
      DEFAULT_REBAKE_TUNING.maxWaitMs +
      16 * (DEFAULT_REBAKE_TUNING.debounceMs / 2);

    expect(scheduler.describe().bakesCompleted).toBeGreaterThanOrEqual(
      Math.floor(until / cycle) - 1
    );
  });

  test('the latency rule raises the budget so a long bake ends inside maxLatencyMs', () => {
    // 2,000 chunks at 0.25 ms each are 500 ms of GPU work: at 1 ms a frame that is 500 frames (8 s at 16 ms).
    const { frames, scheduler, time } = setup({}, 2000);

    scheduler.event(LightingInput.Sun);
    frames(1);

    const startedAt = time.now();

    while (scheduler.state() !== 'idle' && time.now() < 20_000) frames(1);
    // From the event: the debounce, then the bake and the blend within maxLatencyMs.
    expect(time.now() - startedAt).toBeLessThanOrEqual(
      DEFAULT_REBAKE_TUNING.debounceMs + DEFAULT_REBAKE_TUNING.maxLatencyMs + 32
    );
  });

  test('every entry in the mask runs exactly once per bake, in table order, and no other', () => {
    const { calls, frames, scheduler } = setup({ blendMs: 0 }, 3);

    scheduler.event(LightingInput.AmbientLook);
    frames(40);
    expect(calls).toEqual([
      'sky-ambient:stage',
      'sky-ambient:begin',
      'sky-ambient:shown'
    ]);
    calls.length = 0;
    scheduler.event(LightingInput.Sun);
    frames(40);
    expect(calls).toEqual([
      'sky-ambient:stage',
      'static-sun-shadow:stage',
      'static-sun-shadow:chunk0',
      'static-sun-shadow:chunk1',
      'static-sun-shadow:chunk2',
      'sky-ambient:begin',
      'static-sun-shadow:begin',
      'sky-ambient:shown',
      'static-sun-shadow:shown'
    ]);
  });

  test('the blend advances by frame time and ends on the new result', () => {
    const { calls, frames, scheduler } = setup({ blendMs: 600 }, 1);

    scheduler.event(LightingInput.Sun);
    frames(15, 16);
    expect(scheduler.state()).toBe('blending');
    expect(calls).not.toContain('static-sun-shadow:shown');
    frames(40, 16);
    expect(calls).toContain('static-sun-shadow:shown');
    expect(scheduler.state()).toBe('idle');
  });
  test('flushNow completes a pending debounced rebake immediately and returns to idle', () => {
    const { calls, scheduler } = setup({}, 4);

    scheduler.event(LightingInput.Sun);
    expect(scheduler.state()).toBe('debouncing');
    scheduler.flushNow();
    expect(scheduler.state()).toBe('idle');
    expect(calls).toContain('static-sun-shadow:chunk3');
    expect(calls).toContain('static-sun-shadow:shown');
    expect(calls).toContain('sky-ambient:shown');
  });
});

describe('LIGHTING_DEPENDENTS (lighting-rebakes.md oracle 2)', () => {
  test('a resource no entry lists is refused, a listed one registers once', () => {
    const scheduler = createRebakeScheduler({
      /** The clock now, ms. */
      now: () => 0,
      tuning: DEFAULT_REBAKE_TUNING
    });
    const calls: string[] = [];

    expect(
      scheduler.register(fakeEntry('planted-unlisted', 1, calls))
    ).toBeInstanceOf(Error);
    expect(
      typeof scheduler.register(fakeEntry('static-sun-shadow', 1, calls))
    ).toBe('function');
    expect(
      scheduler.register(fakeEntry('static-sun-shadow', 1, calls))
    ).toBeInstanceOf(Error);
  });

  test('the table keeps the dependency order and the entries T-458 builds', () => {
    const orders = LIGHTING_DEPENDENTS.map((row) => row.order);

    expect(orders).toEqual([...orders].sort((left, right) => left - right));
    expect(
      LIGHTING_DEPENDENTS.filter((row) => row.builtBy === 'T-458').map(
        (row) => row.id
      )
    ).toEqual(['sky-ambient', 'static-sun-shadow']);
  });
});
