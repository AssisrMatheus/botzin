// spec: docs/modern-rendering/dynamic-resolution.md#as-built-t-456
import { describe, expect, test } from 'bun:test';

import {
  createDynamicResolution,
  inspectorGpuSample
} from './dynamic-resolution.ts';
import { CLASSIC_RESOLVE, type ResolveSetup } from './resolve-setup.ts';

/** A run-time scale over a fake clock at 60 Hz and a GPU sample `gpu(scale)`. */
const harness = (gpu: (scale: number) => number) => {
  let time = 0;
  let current = 1;
  const dynamic = createDynamicResolution({
    /** The GPU milliseconds of the frame drawn at the current scale. */
    gpuMs: () => gpu(current),
    /** Advances 1/60 s per read. */
    now: () => (time += 1000 / 60)
  });

  return {
    dynamic,
    /** Draws `frames` frames; returns the scales. */
    run: (frames: number) => {
      const scales: number[] = [];

      for (let frame = 0; frame < frames; frame += 1) {
        current = dynamic.frame();
        scales.push(current);
      }

      return scales;
    }
  };
};

const AUTO: ResolveSetup = {
  ...CLASSIC_RESOLVE,
  scaleMode: 'auto',
  targetFps: 60
};

describe('the run-time render scale (dynamic-resolution.md, oracle additions 2 and 4)', () => {
  test('Classic (Off) never samples and stays at scale 1', () => {
    let reads = 0;
    const dynamic = createDynamicResolution({
      /** Counts the reads. */
      gpuMs: () => (reads += 1),
      /** A clock that never moves. */
      now: () => 0
    });

    for (let frame = 0; frame < 200; frame += 1)
      expect(dynamic.frame()).toBe(1);
    expect(reads).toBe(0);
    expect(dynamic.describe().trace.scale).toEqual([]);
  });

  test('Fixed renders at the clamped scale; Off at 1', () => {
    const { dynamic } = harness(() => 1);

    dynamic.configure({ ...CLASSIC_RESOLVE, scale: 0.77, scaleMode: 'fixed' });
    expect(dynamic.frame()).toBe(0.77);
    dynamic.configure(CLASSIC_RESOLVE);
    expect(dynamic.frame()).toBe(1);
  });

  test('an injected load moves Auto down to the step that fits, and the trace records it', () => {
    // 20 ms of resolution-bound work at scale 1 against a 14.2 ms budget (60 fps): fits from 0.77 down.
    const { dynamic, run } = harness((scale) => 2 + 18 * scale * scale);

    dynamic.configure(AUTO);
    const scales = run(400);
    const settled = scales.at(-1) ?? 1;

    expect(settled).toBeLessThan(1);
    expect(2 + 18 * settled * settled).toBeLessThan(0.95 * (850 / 60));
    const { trace } = dynamic.describe();

    expect(trace.scale.length).toBe(400);
    expect(trace.reason).toContain('down');
  });

  test('Auto to Fixed keeps the controller scale until the slider moves', () => {
    const { dynamic, run } = harness(() => 30);

    dynamic.configure(AUTO);
    run(300);
    const reached = dynamic.scale();

    expect(reached).toBeLessThan(1);
    dynamic.configure({ ...AUTO, scaleMode: 'fixed' });
    expect(dynamic.frame()).toBe(reached);
    dynamic.configure({ ...AUTO, scale: 0.87, scaleMode: 'fixed' });
    expect(dynamic.frame()).toBe(0.87);
  });

  test('forceStep picks a step whatever the mode, and -1 hands back to the mode', () => {
    const { dynamic } = harness(() => 1);

    dynamic.setLevers({ forceStep: 2 });
    expect(dynamic.frame()).toBe(0.67);
    dynamic.setLevers({ forceStep: -1 });
    expect(dynamic.frame()).toBe(1);
  });
});

describe('the Inspector GPU sample', () => {
  test('the newest resolved frame once, without the unscaled passes; NaN without an Inspector', () => {
    const frames = [
      {
        computes: [],
        frameId: 1,
        renders: [{ gpu: 1, name: 'scene' }],
        resolvedCompute: true,
        resolvedRender: true
      },
      {
        computes: [{ gpu: 0.5, name: 'depth-pyramid.0' }],
        frameId: 2,
        renders: [
          { gpu: 2, name: 'scene' },
          { gpu: 4, name: 'shadow.cascade0' }
        ],
        resolvedCompute: true,
        resolvedRender: true
      },
      {
        frameId: 3,
        renders: [{ gpu: 9, name: 'scene' }],
        resolvedCompute: false,
        resolvedRender: false
      }
    ];
    const sample = inspectorGpuSample({ inspector: { frames } });

    expect(sample()).toBe(2.5);
    expect(sample()).toBe(-1);
    expect(inspectorGpuSample({ inspector: null })()).toBeNaN();
  });
});
