// The frame cap (T-456, Limit fps and Target fps): decides, for each animation-loop callback, whether the loop delivers
// a frame. A skipped callback delivers nothing and leaves the loop's clock where it was, so the next delivered frame's
// delta covers the whole time since the last one: the scene's fixed-step accumulator runs the same simulation ticks per
// second, and its interpolation reads the same clock, whatever the cap (game-loop practices, "Fixed step"). Pure: no
// browser API, so Bun tests drive it with a fake clock.
// spec: docs/modern-rendering/dynamic-resolution.md#frame-cap-as-built-t-456

/**
 * How early a callback may come and still count as on time, in milliseconds: animation-frame times jitter by a fraction
 * of a millisecond, and a cap equal to the refresh rate must not drop every other frame.
 */
const SLACK_MS = 2;

/** Creates the cap; it starts off (every callback draws). */
// spec: docs/modern-rendering/dynamic-resolution.md#frame-cap-as-built-t-456
export const createFrameLimiter = () => {
  const state = new Float64Array(2);
  const INTERVAL = 0;
  const NEXT = 1;

  state[NEXT] = Number.NaN;

  return {
    /** The cap in frames per second, or 0 when off. */
    fps: () => {
      const interval = state[INTERVAL] ?? 0;

      return interval > 0 ? 1000 / interval : 0;
    },
    /** Forgets the schedule (a loop start): the next callback draws. */
    reset: () => {
      state[NEXT] = Number.NaN;
    },
    /** Sets the cap; `null`, 0 or a negative rate turns it off. */
    set: (fps: null | number) => {
      state[INTERVAL] = fps !== null && fps > 0 ? 1000 / fps : 0;
      state[NEXT] = Number.NaN;
    },
    /** Whether the callback at `timeMs` delivers a frame; records the next deadline when it does. */
    shouldDraw: (timeMs: number) => {
      const interval = state[INTERVAL] ?? 0;

      if (interval <= 0) return true;

      const next = state[NEXT] ?? Number.NaN;
      const slack = Math.min(SLACK_MS, interval / 4);

      if (!Number.isNaN(next) && timeMs + slack < next) return false;

      // On schedule, the deadline moves by one interval, so the average rate is the cap; after a stall it restarts from now.
      state[NEXT] =
        Number.isNaN(next) || timeMs - next > interval
          ? timeMs + interval
          : next + interval;

      return true;
    }
  };
};

/** The cap: the success value of {@link createFrameLimiter}. */
export type FrameLimiter = ReturnType<typeof createFrameLimiter>;
