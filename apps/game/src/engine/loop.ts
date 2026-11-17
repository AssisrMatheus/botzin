// The page's one frame loop, on the renderer's animation loop. Each frame it calls exactly one function, the active
// scene's `frame(info)`, with one reused `FrameInfo`; it measures frame metrics only while someone subscribes.

/** The active scene's per-frame function; it ends with its render stack's render call. */
export type FrameFunction = (info: FrameInfo) => void;

/** What a scene's frame receives. One object per loop, written in place every frame: never keep a reference to read later. */
// spec: docs/specs/game/engine/engine-and-scene.md#the-frame-loop
export type FrameInfo = {
  /** Seconds since the previous frame; near zero on the first frame after `start`. */
  readonly deltaS: number;
  /** Seconds of frame time since the loop was created (the sum of every `deltaS`). */
  readonly elapsedS: number;
  /** Frames delivered since the loop was created. */
  readonly frame: number;
};

/** A frame-metrics subscriber: main-thread time of the frame and time since the previous one, in milliseconds. */
export type FrameMetricsListener = (cpuMs: number, intervalMs: number) => void;

/** The loop's handle. */
// spec: docs/specs/game/engine/engine-and-scene.md#the-frame-loop
export type Loop = {
  /** Stops the loop and drops the active frame and every metrics subscriber. Idempotent. */
  readonly dispose: () => void;
  /** Whether the loop is scheduled. */
  readonly isRunning: () => boolean;
  /** Subscribes to frame metrics; returns the unsubscribe function. Nothing is measured while nobody subscribes. */
  readonly onMetrics: (listener: FrameMetricsListener) => () => void;
  /** Sets the one function called per frame, or `null` to call nothing (before a scene activates). */
  readonly setActive: (frame: FrameFunction | null) => void;
  /** Schedules the loop and re-seeds the clock: the next frame reports a near-zero delta, not the whole pause. */
  readonly start: () => void;
  /**
   * Manual clock only (`?clock=manual`, debug builds): runs one frame now with `deltaS` of frame time. Under the
   * manual clock, scheduled frames still run, with a zero delta, so a held scene keeps drawing.
   */
  readonly step: (deltaS: number) => void;
  /** Unschedules the loop. */
  readonly stop: () => void;
};

/** What the loop is built from: injected, so tests drive it without a renderer. */
export type LoopOptions = {
  /** Under a manual clock, time advances only through `step`. */
  readonly manualClock?: boolean;
  /** The monotonic clock in milliseconds that frame metrics read; `performance.now` by default. */
  readonly now?: () => number;
  /** Installs or removes the per-frame callback: `renderer.setAnimationLoop` in the engine. */
  readonly schedule: (callback: ((timeMs: number) => void) | null) => void;
};

/** Creates the loop; it is stopped until `start`. */
// spec: docs/specs/game/engine/engine-and-scene.md#the-frame-loop
export const createLoop = (options: LoopOptions): Loop => {
  const { manualClock = false, schedule } = options;
  const now = options.now ?? (() => performance.now());
  // The one FrameInfo: mutable here, read-only to every scene.
  const info = { deltaS: 0, elapsedS: 0, frame: 0 };
  const metricsListeners = new Set<FrameMetricsListener>();
  let metricsOrder: FrameMetricsListener[] | undefined;
  let active: FrameFunction | null = null;
  let running = false;
  let disposed = false;
  let seeded = false;
  let lastTimeMs = 0;
  let lastFrameAtMs = 0;
  let hasLastFrame = false;

  /** Writes the reused FrameInfo, calls the active frame and publishes metrics when subscribed. */
  const deliver = (deltaS: number) => {
    info.deltaS = deltaS;
    info.elapsedS += deltaS;
    info.frame += 1;

    if (metricsListeners.size === 0) {
      active?.(info);
      hasLastFrame = false;

      return;
    }

    const startMs = now();

    active?.(info);

    const endMs = now();
    const intervalMs = hasLastFrame ? startMs - lastFrameAtMs : 0;

    lastFrameAtMs = startMs;
    hasLastFrame = true;
    metricsOrder ??= [...metricsListeners];

    const snapshot = metricsOrder;

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- an indexed loop makes no iterator
    for (let index = 0; index < snapshot.length; index += 1) {
      snapshot[index]?.(endMs - startMs, intervalMs);
    }
  };

  /** The animation-loop callback: frame time to a delta in seconds. */
  const tick = (timeMs: number) => {
    const deltaMs = seeded && !manualClock ? timeMs - lastTimeMs : 0;

    lastTimeMs = timeMs;
    seeded = true;
    deliver(deltaMs > 0 ? deltaMs / 1000 : 0);
  };

  /** Schedules the loop and re-seeds the clock. */
  const start = () => {
    if (disposed || running) {
      return;
    }

    running = true;
    seeded = false;
    hasLastFrame = false;
    schedule(tick);
  };

  /** Unschedules the loop. */
  const stop = () => {
    if (!running) {
      return;
    }

    running = false;
    schedule(null);
  };

  /** Runs one manual-clock frame. */
  const step = (deltaS: number) => {
    if (disposed || !manualClock) {
      return;
    }

    deliver(deltaS);
  };

  /** Adds a metrics listener; returns its unsubscribe. */
  const onMetrics = (listener: FrameMetricsListener) => {
    if (disposed) {
      return () => undefined;
    }

    metricsListeners.add(listener);
    metricsOrder = undefined;

    return () => {
      if (metricsListeners.delete(listener)) {
        metricsOrder = undefined;
      }
    };
  };

  /** Stops the loop and drops the frame and the listeners. */
  const dispose = () => {
    if (disposed) {
      return;
    }

    stop();
    disposed = true;
    active = null;
    metricsListeners.clear();
    metricsOrder = undefined;
  };

  return {
    dispose,
    /** Whether the loop is scheduled. */
    isRunning: () => running,
    onMetrics,
    /** Sets the one function called per frame. */
    setActive: (frame) => {
      if (!disposed) {
        active = frame;
      }
    },
    start,
    step,
    stop
  };
};
