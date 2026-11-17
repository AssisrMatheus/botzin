import { describe, expect, test } from 'bun:test';

import { createLoop, type FrameInfo } from './loop.ts';

/** A fake animation loop: the test calls `fire(timeMs)` where the renderer would call back. */
const fakeSchedule = () => {
  let callback: ((timeMs: number) => void) | null = null;

  return {
    /** Calls the scheduled callback as the renderer would. */
    fire: (timeMs: number) => {
      callback?.(timeMs);
    },
    /** Whether a callback is installed. */
    isScheduled: () => callback !== null,
    /** Installs or removes the callback. */
    schedule: (next: ((timeMs: number) => void) | null) => {
      callback = next;
    }
  };
};

// spec: docs/specs/game/engine/engine-and-scene.md#the-frame-loop
describe('createLoop', () => {
  test('calls nothing before a scene activates', () => {
    const fake = fakeSchedule();
    const loop = createLoop({ schedule: fake.schedule });

    loop.start();
    fake.fire(0);
    fake.fire(16);

    expect(fake.isScheduled()).toBe(true);
  });

  test('calls exactly the one active frame with one reused FrameInfo', () => {
    const fake = fakeSchedule();
    const loop = createLoop({ schedule: fake.schedule });
    const infos: FrameInfo[] = [];
    const deltas: number[] = [];
    let other = 0;

    loop.setActive(() => (other += 1));
    loop.setActive((info) => {
      infos.push(info);
      deltas.push(info.deltaS);
    });
    loop.start();
    fake.fire(1000);
    fake.fire(1016);
    fake.fire(1048);

    expect(other).toBe(0);
    expect(infos[0]).toBe(infos[2]);
    expect(deltas).toEqual([0, 0.016, 0.032]);
    expect(infos[0]?.frame).toBe(3);
    expect(infos[0]?.elapsedS).toBeCloseTo(0.048, 9);
  });

  test('start re-seeds the clock, so a pause is not one long delta', () => {
    const fake = fakeSchedule();
    const loop = createLoop({ schedule: fake.schedule });
    const deltas: number[] = [];

    loop.setActive((info) => deltas.push(info.deltaS));
    loop.start();
    fake.fire(0);
    fake.fire(10);
    loop.stop();

    expect(fake.isScheduled()).toBe(false);

    loop.start();
    fake.fire(60_000);
    fake.fire(60_020);

    expect(deltas).toEqual([0, 0.01, 0, 0.02]);
  });

  test('measures frame metrics only while subscribed', () => {
    const fake = fakeSchedule();
    let reads = 0;
    let clockMs = 0;
    const loop = createLoop({
      /** A manual monotonic clock that counts its reads. */
      now: () => {
        reads += 1;

        return clockMs;
      },
      schedule: fake.schedule
    });
    const metrics: [number, number][] = [];

    loop.setActive(() => {
      clockMs += 3;
    });
    loop.start();
    fake.fire(0);

    expect(reads).toBe(0);

    const off = loop.onMetrics((cpuMs, intervalMs) =>
      metrics.push([cpuMs, intervalMs])
    );

    clockMs = 100;
    fake.fire(16);
    clockMs = 120;
    fake.fire(32);
    off();
    fake.fire(48);

    expect(metrics).toEqual([
      [3, 0],
      [3, 20]
    ]);
    expect(reads).toBe(4);
  });

  test('a manual clock advances only through step, and scheduled frames still draw', () => {
    const fake = fakeSchedule();
    const loop = createLoop({ manualClock: true, schedule: fake.schedule });
    const deltas: number[] = [];

    loop.setActive((info) => deltas.push(info.deltaS));
    loop.start();
    fake.fire(0);
    fake.fire(500);
    loop.step(0.25);

    expect(deltas).toEqual([0, 0, 0.25]);
  });

  test('step does nothing without a manual clock', () => {
    const fake = fakeSchedule();
    const loop = createLoop({ schedule: fake.schedule });
    let calls = 0;

    loop.setActive(() => (calls += 1));
    loop.step(1);

    expect(calls).toBe(0);
  });

  test('dispose unschedules and drops the active frame', () => {
    const fake = fakeSchedule();
    const loop = createLoop({ schedule: fake.schedule });
    let calls = 0;

    loop.setActive(() => (calls += 1));
    loop.start();
    loop.dispose();
    loop.dispose();
    fake.fire(0);
    loop.start();

    expect(fake.isScheduled()).toBe(false);
    expect(loop.isRunning()).toBe(false);
    expect(calls).toBe(0);
  });
});
