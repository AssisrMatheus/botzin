import type { Disposer } from '../disposer.ts';
import type { Loop } from '../loop.ts';
import type { Scene } from './scene-definition.ts';

/**
 * Whether the page asked for the development measurement (`?warmupmetrics`). Without it nothing is logged, so a dev page
 * keeps an empty console (the e2e console checks) and runs no frame subscription.
 */
// spec: docs/specs/game/engine/shader-warm-up.md#rules
export const wantsWarmUpMetrics = (input: unknown) =>
  typeof input === 'object' &&
  input !== null &&
  'warmUpMetrics' in input &&
  input.warmUpMetrics === true;

/** Times the existing lifecycle hook, unless the page requested the development comparison; true when it logged. */
// spec: docs/specs/game/engine/shader-warm-up.md#rules
export const measureWarmUp = async (
  scene: Scene,
  signal: AbortSignal,
  input: unknown
) => {
  const skip =
    typeof input === 'object' &&
    input !== null &&
    'skipWarmUp' in input &&
    input.skipWarmUp === true;
  const wanted = wantsWarmUpMetrics(input);
  const start = performance.now();
  if (!skip) await scene.warmUp?.(signal);
  if (wanted)
    console.info('warm-up ms', performance.now() - start, 'skipped', skip);
  return wanted;
};

/** Records precisely the first 60 delivered frames of the ready scene. */
// spec: docs/specs/game/engine/shader-warm-up.md#rules
export const measureReadyFrames = (loop: Loop, disposer: Disposer) => {
  const samples = new Float64Array(60);
  let count = 0;
  /** Unsubscribes once the last sample is delivered. */
  let stop: () => void = () => undefined;
  /** Logs outside the frame callback. */
  const report = () => {
    stop();
    console.info('first 60 frame cpuMs', JSON.stringify(Array.from(samples)));
  };
  const unsubscribe = loop.onMetrics((cpuMs) => {
    samples[count] = cpuMs;
    count += 1;
    if (count === samples.length) {
      queueMicrotask(report);
    }
  });
  stop = disposer.add(unsubscribe);
};
