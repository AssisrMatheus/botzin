// The dynamic-resolution controller (T-456, dynamic-resolution.md "Controller"): Unreal's budget, history and panic rules,
// HDRP's asymmetric windows and drei's flip-flop guard over six fixed scale steps. It sees one sample per drawn frame
// (the GPU milliseconds of the resolution-bound passes, or the frame interval when timestamps are missing) and answers
// the step to draw the next frame at. Pure and allocation-free per frame: two fixed `Float32Array`s, no three.js, so
// Bun tests drive it without a GPU.
// spec: docs/modern-rendering/dynamic-resolution.md#controller

/** The fixed linear scales the scene pass may take (dynamic-resolution.md, "Scale steps"). */
export const SCALE_STEPS = [0.5, 0.59, 0.67, 0.77, 0.87, 1] as const;

/** The highest step index. */
export const MAX_STEP = SCALE_STEPS.length - 1;

/** Frames per evaluation window. */
const WINDOW = 30;

/** Consecutive frames over 1.5 times the budget that trigger a panic. */
const PANIC_FRAMES = 3;

/** Reversals inside {@link GUARD_SPAN} frames that trigger the flip-flop guard ("more than 4"). */
const GUARD_REVERSALS = 5;

/** Frames the reversal count looks back over. */
const GUARD_SPAN = 600;

/** Frames the guard holds the lower step. */
const GUARD_HOLD = 1800;

/** Frames a fallback-mode step down that did not help is held back. */
const FALLBACK_HOLD = 600;

/** Why the controller moved, or that it held. */
export type ScaleReason = 'down' | 'guard' | 'hold' | 'panic' | 'undo' | 'up';

/** The step index nearest at or below `scale`. */
export const stepAtOrBelow = (scale: number) => {
  let step = 0;

  for (let index = 0; index <= MAX_STEP; index += 1) {
    if ((SCALE_STEPS[index] ?? 1) <= scale + 1e-6) step = index;
  }

  return step;
};

/** Creates the controller; it starts at `startStep`, inside `[minStep, maxStep]`. */
// spec: docs/modern-rendering/dynamic-resolution.md#controller
export const createResolutionController = (options: {
  readonly budgetMs: number;
  readonly maxStep?: number;
  readonly minStep?: number;
  readonly startStep?: number;
}) => {
  const window = new Float32Array(WINDOW);
  const sorted = new Float32Array(WINDOW);
  const reversals = new Float64Array(GUARD_REVERSALS);
  let budgetMs = options.budgetMs;
  let minStep = options.minStep ?? 0;
  let maxStep = options.maxStep ?? MAX_STEP;
  let step = Math.min(maxStep, Math.max(minStep, options.startStep ?? maxStep));
  let count = 0;
  let cpuBound = 0;
  let cooldown = 0;
  let over = 0;
  let quietWindows = 0;
  let frame = 0;
  let lastDirection = 0;
  let reversalCount = 0;
  let guardUntil = -1;
  let guardCap = MAX_STEP;
  let holdUntil = -1;
  // Fallback mode: the window's 90th percentile before the last step down, to undo a step that did not help.
  let fallbackBefore = Number.NaN;
  let reason: ScaleReason = 'hold';

  /** Starts an empty window. */
  const clearWindow = () => {
    count = 0;
    cpuBound = 0;
  };

  /** The 90th percentile of the full window. */
  const p90 = () => {
    sorted.set(window);
    sorted.sort();

    return sorted[Math.floor(0.9 * (WINDOW - 1))] ?? 0;
  };

  /** Records a direction change for the flip-flop guard; returns whether the guard fires. */
  const noteDirection = (direction: number) => {
    if (lastDirection !== 0 && direction !== lastDirection) {
      reversals[reversalCount % GUARD_REVERSALS] = frame;
      reversalCount += 1;
    }

    lastDirection = direction;

    if (reversalCount < GUARD_REVERSALS) return false;

    // The oldest of the last five reversals is the slot the next write takes.
    const oldest = reversals[reversalCount % GUARD_REVERSALS] ?? 0;

    return frame - oldest <= GUARD_SPAN;
  };

  /** Moves the step inside the allowed range and starts a cooldown. */
  const move = (delta: number, frames: number, why: ScaleReason) => {
    const previous = step;
    const ceiling = frame < guardUntil ? Math.min(maxStep, guardCap) : maxStep;

    step = Math.min(ceiling, Math.max(minStep, step + delta));
    clearWindow();
    cooldown = frames;
    quietWindows = 0;
    reason = why;

    if (step !== previous && noteDirection(Math.sign(step - previous))) {
      // Flip-flop: stay at the lower of the two steps for a long while.
      guardCap = Math.min(step, previous);
      step = guardCap;
      guardUntil = frame + GUARD_HOLD;
      reversalCount = 0;
      lastDirection = 0;
      reason = 'guard';
    }

    return step;
  };

  /**
   * Feeds one drawn frame: `gpuMs` is the GPU time of the resolution-bound passes (`NaN` when no timestamp arrived),
   * `intervalMs` the time since the previous drawn frame (`NaN` when unknown). Returns the step for the next frame.
   */
  const sample = (gpuMs: number, intervalMs: number) => {
    frame += 1;
    reason = 'hold';

    const fallback = !Number.isFinite(gpuMs);
    const value = fallback ? intervalMs : gpuMs;

    // A frame with no sample is skipped, not counted as zero (dynamic-resolution.md, "Pitfalls").
    if (!Number.isFinite(value)) return step;
    if (frame < holdUntil) return step;

    over = value > 1.5 * budgetMs ? over + 1 : 0;

    if (over >= PANIC_FRAMES) {
      over = 0;

      return move(-2, WINDOW, 'panic');
    }

    // During a cooldown the window does not fill: the frames just after a reallocation are not the new step's cost.
    if (cooldown > 0) {
      cooldown -= 1;

      return step;
    }

    window[count] = value;
    count += 1;
    // CPU-bound: the interval is over budget while the GPU has room; lowering the resolution would not help.
    if (!fallback && intervalMs > budgetMs && gpuMs < 0.75 * budgetMs)
      cpuBound += 1;

    if (count < WINDOW) return step;

    const t = p90();
    const mostlyCpuBound = cpuBound * 2 > WINDOW;

    clearWindow();

    if (mostlyCpuBound) {
      quietWindows = 0;

      return step;
    }

    if (fallback && Number.isFinite(fallbackBefore)) {
      const before = fallbackBefore;

      fallbackBefore = Number.NaN;

      // The step down did not shorten the frame interval: undo it and hold (dynamic-resolution.md, "CPU-bound frames").
      if (t >= 0.95 * before) {
        move(1, WINDOW, 'undo');
        holdUntil = frame + FALLBACK_HOLD;

        return step;
      }
    }

    if (t > 0.95 * budgetMs) {
      if (fallback) fallbackBefore = t;

      return move(-1, WINDOW, 'down');
    }

    quietWindows = t < 0.75 * budgetMs ? quietWindows + 1 : 0;

    if (quietWindows >= 3) return move(1, 2 * WINDOW, 'up');

    return step;
  };

  return {
    /** The budget in GPU milliseconds now. */
    budgetMs: () => budgetMs,
    /** The live bounds and budget; the step is clamped into the new bounds now. */
    configure: (next: {
      readonly budgetMs?: number;
      readonly maxStep?: number;
      readonly minStep?: number;
    }) => {
      budgetMs = next.budgetMs ?? budgetMs;
      minStep = Math.max(0, Math.min(MAX_STEP, next.minStep ?? minStep));
      maxStep = Math.max(minStep, Math.min(MAX_STEP, next.maxStep ?? maxStep));
      step = Math.min(maxStep, Math.max(minStep, step));
    },
    /** Why the last sample moved the step, or `hold`. */
    reason: () => reason,
    /** Starts again from `startStep` with an empty window and no history (a mode switch, a restart). */
    reset: (startStep: number) => {
      step = Math.min(maxStep, Math.max(minStep, startStep));
      clearWindow();
      cooldown = 0;
      over = 0;
      quietWindows = 0;
      lastDirection = 0;
      reversalCount = 0;
      guardUntil = -1;
      holdUntil = -1;
      fallbackBefore = Number.NaN;
      reason = 'hold';
    },
    sample,
    /** The step now. */
    step: () => step
  };
};

/** The controller: the success value of {@link createResolutionController}. */
export type ResolutionController = ReturnType<
  typeof createResolutionController
>;
