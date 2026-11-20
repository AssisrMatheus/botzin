// The fixed-tick accumulator (ADR 0006, INV-NET-002): wall-clock time goes in, a whole number of simulation ticks
// and the fraction of a tick left over come out. The simulation never sees a frame time; the renderer draws
// `lerp(prev, curr, alpha)` with the fraction.

/**
 * Most ticks one frame may run: a long stall (a hidden tab) is dropped, not replayed (no spiral of death). The
 * engine feeds at most 250 ms a frame, which with the up to 31 ms left over stays below this, so a slow frame
 * loses no time.
 */
export const MAX_TICKS_PER_FRAME = 10;

/**
 * The time block of {@link createFixedLoop}'s `advanceBlock`: the wall-clock milliseconds in, the tick fraction out. A plain
 * object with number fields, not a typed array: an indexed read needs `?? 0`, which makes the double a tagged value that is
 * boxed in the lower tiers (T-340).
 */
export type TimeBlock = { alpha: number; deltaMs: number };

/** Makes a zeroed time block. */
export const createTimeBlock = (): TimeBlock => ({ alpha: 0, deltaMs: 0 });

/**
 * The milliseconds held over to the next frame. A class, not a `{ left: 0 }` literal: a literal shares its hidden class
 * with every one-key `left` literal any loaded code makes, and tailwind-merge's `{ left: scaleInset() }` (the UI's `cn`,
 * T-413) turns that field into a tagged one, so each double written to it became a new heap number per frame (T-415).
 * An instance of its own class keeps its own map and a double field.
 */
class HeldTime {
  /** Milliseconds not yet simulated. */
  left = 0;
}

/** Creates the accumulator for a tick length in milliseconds (`ruleset.tickMs`, read from the simulation). */
export const createFixedLoop = (
  tickMs: number,
  maxTicks = MAX_TICKS_PER_FRAME
) => {
  // A closure-captured `let` holding a double is a heap number replaced on every write; a field of a plain object is not, and reading it needs no `?? 0`, which boxes the double in the lower tiers (T-331, T-340).
  const cell = new HeldTime();
  /** The result, reused: the caller reads it before the next call. */
  const result = { alpha: 0, ticks: 0 };

  /** Scratch time cells for {@link advance}. */
  const own = createTimeBlock();

  /**
   * Adds the wall-clock milliseconds in `block.deltaMs`; returns the ticks to simulate now and writes the fraction of a tick
   * left into `block.alpha`. No double crosses the call (T-340).
   */
  const advanceBlock = (block: TimeBlock) => {
    // `Math.max(0, x)` and `Math.min(x, cap)` as comparisons, the same results for every finite input: the builtin calls box
    // their arguments and results in Maglev code (T-400).
    const wall = block.deltaMs;
    let held = cell.left;

    if (wall > 0) {
      held += wall;
    }

    if (held > maxTicks * tickMs) {
      held = maxTicks * tickMs;
    }

    // `| 0`: a whole number as an int32 is a small integer when returned, not a heap number (T-340).
    const ticks = Math.floor(held / tickMs) | 0;

    const left = held - ticks * tickMs;

    cell.left = left;

    block.alpha = left / tickMs;

    return ticks;
  };

  /** Adds `deltaMs` of wall-clock time; returns the ticks to simulate now and the fraction of a tick left. */
  const advance = (deltaMs: number) => {
    own.deltaMs = deltaMs;
    result.ticks = advanceBlock(own);
    result.alpha = own.alpha;

    return result;
  };

  return { advance, advanceBlock };
};
