// The render scale at run time (T-456, dynamic-resolution.md "As built"): the three modes (Off, Fixed, Auto), the
// controller over the frame's signals, the debug levers (`dynamicResolution.forceStep`, bounds, an injected load) and
// a fixed ring of the controller's decisions that the perf snapshot reads as a trace. The pipeline calls `frame()` once
// per drawn frame, before it draws, and applies the scale it returns at that frame boundary. No three.js import and no
// per-frame allocation: the signals come in as functions, the ring is typed arrays.
// spec: docs/modern-rendering/dynamic-resolution.md#as-built-t-456
import {
  createResolutionController,
  MAX_STEP,
  SCALE_STEPS,
  type ScaleReason,
  stepAtOrBelow
} from './resolution-controller.ts';
import {
  CLASSIC_RESOLVE,
  resolveRenderScale,
  type ResolveSetup
} from './resolve-setup.ts';

/** Frames the trace ring holds (10 s at 60 fps). */
export const TRACE_FRAMES = 600;

/** Frames the controller idles after a mode switch or a restart (shader compiles; dynamic-resolution.md). */
const IDLE_FRAMES = 60;

/** Frames per block of the refresh-rate estimate. */
const REFRESH_BLOCK = 120;

/** The reasons as codes in the trace ring. */
const REASONS: readonly ScaleReason[] = [
  'hold',
  'down',
  'up',
  'panic',
  'guard',
  'undo'
];

/** The debug levers' values (`dynamicResolution` group); development and debug builds set them. */
export type ResolutionLevers = {
  /** Forces one step (0 to 5) whatever the mode, or -1 for none. */
  readonly forceStep: number;
  /** Synthetic GPU milliseconds at scale 1, added to the sample in proportion to the pixel count (0 = none). */
  readonly loadMs: number;
  readonly maxStep: number;
  readonly minStep: number;
};

/** The signals a frame's sample is read from. */
export type ResolutionSignals = {
  /**
   * The GPU milliseconds of the resolution-bound passes of the newest frame not read before; -1 while the next one is
   * in flight; `NaN` when this build has no GPU timestamps (the interval is the sample then).
   */
  readonly gpuMs: () => number;
  /** A monotonic clock in milliseconds. */
  readonly now: () => number;
};

/** Creates the run-time render scale; it starts in Off mode at scale 1 (Classic). */
// spec: docs/modern-rendering/dynamic-resolution.md#as-built-t-456
export const createDynamicResolution = (signals: ResolutionSignals) => {
  let setup: ResolveSetup = CLASSIC_RESOLVE;
  let levers: ResolutionLevers = {
    forceStep: -1,
    loadMs: 0,
    maxStep: MAX_STEP,
    minStep: 0
  };
  let scale = 1;
  let idle = 0;
  // The last frame's clock and the refresh block's shortest interval live in typed-array cells: a double stored in a
  // closure variable is a new heap number per frame (T-466, `docs/research/hud-allocation.md`).
  const clock = new Float64Array([0, Number.POSITIVE_INFINITY]);
  /** Whether `clock[0]` holds the previous sampled frame (a boolean: nothing boxed in any tier). */
  let clockSeeded = false;
  let refreshHz = 0;
  let blockCount = 0;
  let frames = 0;
  const trace = {
    frame: new Float64Array(TRACE_FRAMES),
    reason: new Uint8Array(TRACE_FRAMES),
    sampleMs: new Float32Array(TRACE_FRAMES),
    scale: new Float32Array(TRACE_FRAMES)
  };
  let traced = 0;
  const controller = createResolutionController({
    budgetMs: resolveRenderScale(setup, refreshHz).budgetMs
  });

  /** The budget of the current target at the measured refresh rate. */
  const budget = () => resolveRenderScale(setup, refreshHz).budgetMs;

  /** Whether frames are sampled at all (Auto, a forced step or a load lever). */
  const active = () => setup.scaleMode === 'auto' || levers.forceStep >= 0;

  /** Records one frame in the ring. */
  const record = (sampleMs: number, reason: ScaleReason) => {
    const slot = traced % TRACE_FRAMES;

    trace.frame[slot] = frames;
    trace.scale[slot] = scale;
    trace.sampleMs[slot] = sampleMs;
    trace.reason[slot] = REASONS.indexOf(reason);
    traced += 1;
  };

  /**
   * Updates the refresh-rate estimate from the frame clock (`clock[0]` the last frame, `clock[1]` the block's shortest
   * interval): the shortest interval of the last full block. Runs only while frames are sampled (T-466).
   */
  const noteFrame = (nowMs: number, intervalMs: number) => {
    clock[0] = nowMs;
    if (!(intervalMs > 0)) return;
    if (intervalMs < (clock[1] ?? Number.POSITIVE_INFINITY)) clock[1] = intervalMs;
    blockCount += 1;
    if (blockCount >= REFRESH_BLOCK) {
      const hz = Math.round(1000 / (clock[1] ?? Number.POSITIVE_INFINITY));

      clock[1] = Number.POSITIVE_INFINITY;
      blockCount = 0;
      // The controller's budget changes only with the rate; reconfiguring on every block allocated (T-466).
      if (hz !== refreshHz) {
        refreshHz = hz;
        controller.configure({ budgetMs: budget() });
      }
    }
  };

  /** The scale the mode asks for when the controller does not run. */
  const fixedScale = () => (setup.scaleMode === 'fixed' ? setup.scale : 1);

  return {
    /** Applies a resolved setup's render-scale part; a mode switch is at most one scale change. */
    configure: (next: ResolveSetup) => {
      const previous = setup;

      setup = next;
      controller.configure({ budgetMs: budget() });
      // A new mode starts a new trace, so a snapshot never carries an earlier mode's decisions (T-456 validator).
      if (next.scaleMode !== previous.scaleMode) traced = 0;

      if (next.scaleMode === 'auto') {
        if (previous.scaleMode !== 'auto') {
          // Off or Fixed to Auto: start from the current scale with an empty window.
          controller.reset(stepAtOrBelow(scale));
          idle = IDLE_FRAMES;
        }
      } else if (!(
        previous.scaleMode === 'auto' &&
        next.scaleMode === 'fixed' &&
        next.scale === previous.scale
      )) {
        // Auto to Fixed keeps the controller's scale until the user moves the slider; every other change takes the mode's.
        scale = fixedScale();
      }
    },
    /** What a check reads: the mode, the scale, the budget and the trace, oldest first (plain data). */
    describe: () => {
      const count = Math.min(traced, TRACE_FRAMES);
      const start = traced - count;
      /** The ring slot of the trace's `index`-th oldest entry. */
      const at = (index: number) => (start + index) % TRACE_FRAMES;

      return {
        budgetMs: controller.budgetMs(),
        levers,
        mode: setup.scaleMode,
        refreshHz,
        scale,
        step: controller.step(),
        targetFps: setup.targetFps,
        trace: {
          frame: Array.from(
            { length: count },
            (_, index) => trace.frame[at(index)] ?? 0
          ),
          reason: Array.from(
            { length: count },
            (_, index) => REASONS[trace.reason[at(index)] ?? 0]
          ),
          sampleMs: Array.from(
            { length: count },
            (_, index) => trace.sampleMs[at(index)] ?? 0
          ),
          scale: Array.from(
            { length: count },
            (_, index) => trace.scale[at(index)] ?? 0
          )
        }
      };
    },
    /** Called once per drawn frame before the draw: reads the signals, steps the controller, returns the scale to draw at. */
    frame: () => {
      frames += 1;

      // Off and Fixed read no clock: `performance.now()` returns a new heap number per call, which the all-classic match
      // paid every frame (T-466 allocation gate). The refresh estimate runs while frames are sampled, the only time its
      // budget is read; an inactive gap is no interval.
      if (!active()) {
        clockSeeded = false;

        return scale;
      }

      const nowMs = signals.now();
      const intervalMs = clockSeeded
        ? nowMs - (clock[0] ?? nowMs)
        : Number.NaN;

      clockSeeded = true;
      noteFrame(nowMs, intervalMs);

      if (levers.forceStep >= 0) {
        scale = SCALE_STEPS[Math.min(MAX_STEP, levers.forceStep)] ?? 1;
        record(Number.NaN, 'hold');

        return scale;
      }

      const gpu = signals.gpuMs();

      // Timestamps exist but none is new: the frame is skipped, not counted (dynamic-resolution.md, "Pitfalls").
      if (gpu < 0) return scale;
      // The injected load scales with the pixel count, as a resolution-bound pass would.
      const load = levers.loadMs * scale * scale;
      const gpuMs = Number.isNaN(gpu) ? gpu : gpu + load;
      const fallbackInterval = Number.isNaN(gpu)
        ? intervalMs + load
        : intervalMs;

      if (idle > 0) {
        idle -= 1;
        record(Number.isNaN(gpuMs) ? fallbackInterval : gpuMs, 'hold');

        return scale;
      }

      const step = controller.sample(gpuMs, fallbackInterval);

      scale = SCALE_STEPS[step] ?? 1;
      record(
        Number.isNaN(gpuMs) ? fallbackInterval : gpuMs,
        controller.reason()
      );

      return scale;
    },
    /** The debug levers' values now. */
    levers: () => levers,
    /** The scale now. */
    scale: () => scale,
    /** Sets the debug levers (development and debug builds); the bounds clamp the step now. */
    setLevers: (next: Partial<ResolutionLevers>) => {
      levers = { ...levers, ...next };
      controller.configure({
        maxStep: levers.maxStep,
        minStep: levers.minStep
      });
      if (levers.forceStep < 0 && setup.scaleMode !== 'auto')
        scale = fixedScale();
      if (setup.scaleMode === 'auto' && levers.forceStep < 0)
        scale = SCALE_STEPS[controller.step()] ?? 1;
    }
  };
};

/** The run-time render scale: the success value of {@link createDynamicResolution}. */
export type DynamicResolution = ReturnType<typeof createDynamicResolution>;

/** One Inspector frame, as far as the GPU sample reads it (r187 `RendererInspector.js` `_createFrame`). */
type InspectorFrame = {
  readonly computes?: readonly {
    readonly gpu?: number;
    readonly name?: string;
  }[];
  readonly frameId?: number;
  readonly renders?: readonly {
    readonly gpu?: number;
    readonly name?: string;
  }[];
  readonly resolvedCompute?: boolean;
  readonly resolvedRender?: boolean;
};

/** Passes that do not scale with the render size (dynamic-resolution.md, "What counts as the sample"). */
const UNSCALED = /shadow|fog-volume|froxel/i;

/**
 * The GPU sample from the three.js Inspector's resolved timestamps (debug sessions with `?inspector`): the newest
 * resolved frame not read before, summed over its passes but the unscaled ones; -1 when none is new, `NaN` without an
 * Inspector. Production has no
 * timestamps until ADR D (deferred), so it falls back to the frame interval.
 */
// spec: docs/modern-rendering/dynamic-resolution.md#as-built-t-456
export const inspectorGpuSample = (renderer: {
  readonly inspector?: unknown;
}) => {
  let lastId = -1;

  return () => {
    const frames = (
      renderer.inspector as
        null | undefined | { frames?: readonly InspectorFrame[] }
    )?.frames;

    if (!Array.isArray(frames)) return Number.NaN;

    for (let index = frames.length - 1; index >= 0; index -= 1) {
      const frame = frames[index] as InspectorFrame | undefined;

      if (frame?.resolvedRender !== true || frame.resolvedCompute !== true)
        continue;

      const id = frame.frameId ?? index;

      if (id <= lastId) return -1;

      lastId = id;

      let total = 0;
      const renders = frame.renders ?? [];
      const computes = frame.computes ?? [];

      // eslint-disable-next-line @typescript-eslint/prefer-for-of -- an indexed loop makes no iterator
      for (let call = 0; call < renders.length; call += 1) {
        const pass = renders[call];

        if (pass !== undefined && !UNSCALED.test(pass.name ?? ''))
          total += pass.gpu ?? 0;
      }

      // eslint-disable-next-line @typescript-eslint/prefer-for-of -- an indexed loop makes no iterator
      for (let call = 0; call < computes.length; call += 1) {
        const pass = computes[call];

        if (pass !== undefined && !UNSCALED.test(pass.name ?? ''))
          total += pass.gpu ?? 0;
      }

      return total;
    }

    return -1;
  };
};
