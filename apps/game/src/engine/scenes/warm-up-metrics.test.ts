import { describe, expect, test } from 'bun:test';

import type { Scene } from './scene-definition.ts';

import { createDisposer } from '../disposer.ts';
import { createLoop } from '../loop.ts';
import { measureReadyFrames, measureWarmUp } from './warm-up-metrics.ts';

// spec: docs/specs/game/engine/shader-warm-up.md#rules
describe('warm-up measurements', () => {
  test('awaits warm-up under the transition signal unless explicitly skipped', async () => {
    const calls: AbortSignal[] = [];
    const scene: Scene = {
      /** No activation needed. */
      activate: () => undefined,
      /** No resources to release. */
      dispose: () => undefined,
      /** No rendering needed. */
      frame: () => undefined,
      /** Records the transition signal. */
      warmUp: (signal) => {
        calls.push(signal);
        return Promise.resolve();
      }
    };
    const signal = new AbortController().signal;
    const lines: unknown[][] = [];
    const old = console.info;
    /** Captures each warm-up report. */
    console.info = (...args: unknown[]) => {
      lines.push(args);
    };
    try {
      // Without the page's `?warmupmetrics` nothing is logged (an empty dev console), and the warm-up still runs.
      expect(await measureWarmUp(scene, signal, {})).toBe(false);
      expect(lines).toHaveLength(0);
      expect(await measureWarmUp(scene, signal, { warmUpMetrics: true })).toBe(
        true
      );
      expect(
        await measureWarmUp(scene, signal, {
          skipWarmUp: true,
          warmUpMetrics: true
        })
      ).toBe(true);
      expect(calls).toEqual([signal, signal]);
      expect(lines).toHaveLength(2);
      expect(lines[0]?.[0]).toBe('warm-up ms');
      expect(typeof lines[0]?.[1]).toBe('number');
      expect(lines[0]?.[3]).toBe(false);
      expect(lines[1]?.[3]).toBe(true);
    } finally {
      console.info = old;
    }
  });
  test('logs exactly 60 ready frames and releases the subscription', async () => {
    const scheduled: { tick: ((time: number) => void) | null } = { tick: null };
    let clock = 0;
    let calls = 0;
    /** The distinct, unequal frame cost of the n-th measured frame. */
    const cost = (n: number) => 0.5 + n * 0.25 + (n % 3);
    const loop = createLoop({
      /** Start reads return the clock; end reads add that frame's cost, so each sample is exact. */
      now: () => {
        calls += 1;
        if (calls % 2 === 1) return clock;
        clock += cost(calls / 2 - 1);
        return clock;
      },
      /** Holds the frame callback. */
      schedule: (next) => {
        scheduled.tick = next;
      }
    });
    const disposer = createDisposer();
    const lines: unknown[][] = [];
    const old = console.info;
    /** Captures the report. */
    console.info = (...args: unknown[]) => {
      lines.push(args);
    };
    try {
      loop.start();
      measureReadyFrames(loop, disposer);
      expect(disposer.size()).toBe(1);
      for (let i = 0; i < 59; i += 1) scheduled.tick?.(i);
      expect(lines).toHaveLength(0);
      scheduled.tick?.(59);
      await Promise.resolve();
      expect(lines).toHaveLength(1);
      expect(JSON.parse(String(lines[0]?.[1]))).toEqual(
        Array.from({ length: 60 }, (_, n) => cost(n))
      );
      expect(disposer.size()).toBe(0);
      expect(calls).toBe(120);
      // The 61st frame has no listener: the loop no longer reads the clock for it.
      scheduled.tick?.(60);
      expect(calls).toBe(120);
      expect(lines).toHaveLength(1);
    } finally {
      console.info = old;
      disposer.dispose();
      loop.dispose();
    }
  });
  test('a scope disposed before frame 60 drops the subscription', () => {
    let calls = 0;
    const scheduled: { tick: ((time: number) => void) | null } = { tick: null };
    const loop = createLoop({
      /** Counts clock reads. */
      now: () => {
        calls += 1;
        return calls;
      },
      /** Holds the frame callback. */
      schedule: (next) => {
        scheduled.tick = next;
      }
    });
    const disposer = createDisposer();

    loop.start();
    measureReadyFrames(loop, disposer);
    scheduled.tick?.(0);
    scheduled.tick?.(1);
    expect(calls).toBe(4);
    disposer.dispose();
    scheduled.tick?.(2);
    expect(calls).toBe(4);
    loop.dispose();
  });
});
