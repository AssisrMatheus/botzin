// The fixed-tick accumulator (ADR 0006, INV-NET-002): wall-clock time goes in, a whole number of simulation ticks
// and the fraction of a tick left over come out. The simulation never sees a frame time; the renderer draws
// `lerp(prev, curr, alpha)` with the fraction.

/**
 * Most ticks one frame may run: a long stall (a hidden tab) is dropped, not replayed (no spiral of death). The
 * engine feeds at most 250 ms a frame, which with the up to 31 ms left over stays below this, so a slow frame
 * loses no time.
 */
export const MAX_TICKS_PER_FRAME = 10;

/** Creates the accumulator for a tick length in milliseconds (`ruleset.tickMs`, read from the simulation). */
export const createFixedLoop = (
  tickMs: number,
  maxTicks = MAX_TICKS_PER_FRAME
) => {
  let accumulator = 0;

  /** Adds `deltaMs` of wall-clock time; returns the ticks to simulate now and the fraction of a tick left. */
  const advance = (deltaMs: number) => {
    accumulator = Math.min(
      accumulator + Math.max(0, deltaMs),
      maxTicks * tickMs
    );

    const ticks = Math.floor(accumulator / tickMs);

    accumulator -= ticks * tickMs;

    return { alpha: accumulator / tickMs, ticks };
  };

  return { advance };
};
