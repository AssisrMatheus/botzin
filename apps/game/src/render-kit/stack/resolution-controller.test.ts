// spec: docs/modern-rendering/dynamic-resolution.md#oracle-additions
import { describe, expect, test } from 'bun:test';

import {
  createResolutionController,
  MAX_STEP,
  SCALE_STEPS,
  stepAtOrBelow
} from './resolution-controller.ts';

const BUDGET = 10;

/** Feeds `frames` GPU samples from `gpu(frame)` with an in-budget interval; returns the steps after each frame. */
const run = (
  controller: ReturnType<typeof createResolutionController>,
  frames: number,
  gpu: (frame: number) => number,
  interval: (frame: number) => number = () => BUDGET / 2
) => {
  const steps: number[] = [];

  for (let frame = 0; frame < frames; frame += 1) {
    steps.push(controller.sample(gpu(frame), interval(frame)));
  }

  return steps;
};

describe('the resolution controller (dynamic-resolution.md, oracle addition 1)', () => {
  test('the six steps, and the step at or below a scale', () => {
    expect([...SCALE_STEPS]).toEqual([0.5, 0.59, 0.67, 0.77, 0.87, 1]);
    expect(stepAtOrBelow(1)).toBe(MAX_STEP);
    expect(stepAtOrBelow(0.8)).toBe(3);
    expect(stepAtOrBelow(0.4)).toBe(0);
  });

  test('1.2 times the budget steps down once per window until the minimum', () => {
    const controller = createResolutionController({ budgetMs: BUDGET });
    const steps = run(controller, 600, () => 1.2 * BUDGET);
    const changes = steps.filter(
      (step, index) => step !== (steps[index - 1] ?? MAX_STEP)
    );

    expect(changes).toEqual([4, 3, 2, 1, 0]);
    // One change per window: the window fills in 30 frames after a 30-frame cooldown.
    expect(steps.indexOf(4)).toBe(29);
    expect(steps.indexOf(3)).toBe(89);
    expect(steps.at(-1)).toBe(0);
  });

  test('0.5 times the budget steps up after three quiet windows', () => {
    const controller = createResolutionController({
      budgetMs: BUDGET,
      startStep: 2
    });
    const steps = run(controller, 200, () => 0.5 * BUDGET);

    expect(steps.indexOf(3)).toBe(89);
    expect(steps.at(-1)).toBeGreaterThan(2);
  });

  test('samples inside the hysteresis band change nothing over 600 frames', () => {
    // The page's oracle says 0.9 and 1.0; 1.0 is above its own 0.95 rule, so the band's samples are used (T-456).
    const controller = createResolutionController({
      budgetMs: BUDGET,
      startStep: 3
    });
    const steps = run(
      controller,
      600,
      (frame) => (frame % 2 === 0 ? 0.8 : 0.9) * BUDGET
    );

    expect(new Set(steps)).toEqual(new Set([3]));
  });

  test('three samples at twice the budget are one panic of two steps', () => {
    const controller = createResolutionController({ budgetMs: BUDGET });
    const steps = run(controller, 3, () => 2 * BUDGET);

    expect(steps).toEqual([MAX_STEP, MAX_STEP, MAX_STEP - 2]);
    expect(controller.reason()).toBe('panic');
  });

  test('the reversal guard holds the lower step after more than four flips', () => {
    const controller = createResolutionController({
      budgetMs: BUDGET,
      startStep: 3
    });
    const reasons: string[] = [];
    let high = true;

    // Alternate: heavy until a step down, then light until a step up, five times over.
    for (
      let frame = 0;
      frame < 3000 && !reasons.includes('guard');
      frame += 1
    ) {
      controller.sample((high ? 1.2 : 0.3) * BUDGET, BUDGET / 2);
      // A guard can leave the step where it was (it holds the lower of the two), so every move is read by its reason.
      if (controller.reason() !== 'hold') {
        reasons.push(controller.reason());
        high = controller.reason() === 'up';
      }
    }

    expect(reasons).toContain('guard');
    const guarded = controller.step();

    // Held: light samples for 1500 more frames do not step up.
    run(controller, 1500, () => 0.3 * BUDGET);
    expect(controller.step()).toBe(guarded);
  });

  test('CPU-bound frames (interval over budget, GPU under 0.75 of it) do not move the scale', () => {
    const controller = createResolutionController({
      budgetMs: BUDGET,
      startStep: 3
    });
    const steps = run(
      controller,
      600,
      () => 0.5 * BUDGET,
      () => 2 * BUDGET
    );

    expect(new Set(steps)).toEqual(new Set([3]));
  });

  test('without timestamps the interval is the sample, and a step down that did not help is undone', () => {
    const controller = createResolutionController({ budgetMs: BUDGET });
    const steps = run(
      controller,
      200,
      () => Number.NaN,
      () => 1.2 * BUDGET
    );

    expect(steps).toContain(MAX_STEP - 1);
    expect(steps.at(-1)).toBe(MAX_STEP);
    expect(controller.reason()).toBe('hold');
  });

  test('a frame without any sample is skipped, and the bounds clamp the step', () => {
    const controller = createResolutionController({
      budgetMs: BUDGET,
      maxStep: 4,
      minStep: 2
    });

    expect(controller.step()).toBe(4);
    run(
      controller,
      100,
      () => Number.NaN,
      () => Number.NaN
    );
    expect(controller.step()).toBe(4);
    run(controller, 600, () => 3 * BUDGET);
    expect(controller.step()).toBe(2);
    controller.configure({ minStep: 3 });
    expect(controller.step()).toBe(3);
  });
});
