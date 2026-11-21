// The match driver (T-059): the fixed-tick loop around one simulation session. It turns wall-clock time into ticks
// (`fixed-loop.ts`), gives each tick the inputs the input source reports, reads each snapshot back through
// the frame reader (`frame-reader.ts`, T-165), and hands the renderer the latest snapshot to interpolate (ADR 0006, 0010, 0011). It holds
// no game rule (INV-STRUCTURE-005): phase, clock, damage and turn order all come out of the simulation.
import type { ContentKeys } from '@botzin/snapshot/snapshot';
import type { EventView, RenderSnapshot } from '@botzin/snapshot/types';

import { SnapshotError } from '@botzin/snapshot/snapshot';

import type { CaptureFrame } from '../demo/recording.ts';
import type { InputBatch } from './input-block.ts';
import type { SimSession } from './sim-wasm.ts';

import {
  createFixedLoop,
  createTimeBlock,
  type TimeBlock
} from './fixed-loop.ts';
import { createFrameReader, freshEventsAfter } from './frame-reader.ts';

/** Where each tick's inputs come from: the snapshot of the tick just simulated, and the tick to simulate next. */
export type InputSource = (
  snapshot: RenderSnapshot,
  nextTick: number
) => InputBatch;

/** What one simulated tick produced. */
export type TickReport = {
  /** Events not reported before (the tail of an unchanged snapshot repeats the previous events). */
  readonly events: readonly EventView[];
  readonly snapshot: RenderSnapshot;
};

/** Creates the driver over a session, the content keys of its snapshot reader and an input source. */
export const createTickDriver = ({
  capture,
  inputs,
  keys,
  onTick,
  session
}: {
  readonly capture?: CaptureFrame | undefined;
  readonly inputs: InputSource;
  readonly keys: ContentKeys;
  /** Called after every simulated tick, in order. */
  readonly onTick: (report: TickReport) => void;
  readonly session: SimSession;
}) => {
  const loop = createFixedLoop(session.tickMs);
  const reader = createFrameReader(keys);
  let lastEventId = 0;
  let latest: Error | RenderSnapshot = new SnapshotError('no snapshot yet');
  // A one-element number tuple, not a captured `let` and not a typed array: a double in a closure variable is a new heap
  // number per write (T-331), and a typed-array read needs `?? 0` (noUncheckedIndexedAccess), which boxes the double in
  // the lower tiers (T-340, `fixed-loop.ts`); a packed-double array element is written in place and read as a plain number.
  // It is also what the manual clock reads as the fed time, so no `stats()` object is built per frame (T-380).
  const fed: [number] = [0];
  let framesDrawn = 0;
  let ticksRun = 0;
  /**
   * The report handed to `onTick`, rewritten each tick: a literal per tick is garbage at tick rate (T-331). A consumer
   * reads it during the call and copies what it keeps, as it already must of the snapshot (a reused buffer).
   */
  const report: { events: readonly EventView[]; snapshot: RenderSnapshot } = {
    events: Object.freeze([]),
    snapshot: undefined as unknown as RenderSnapshot
  };

  /** Reports one tick to `onTick` through the shared report. */
  const reportTick = (
    events: readonly EventView[],
    snapshot: RenderSnapshot
  ) => {
    report.events = events;
    report.snapshot = snapshot;
    onTick(report);
  };

  /** Reads and optionally keeps the tick's complete frame before WASM reuses its memory. */
  const readTickFrame = (
    memory: ArrayBufferLike,
    pointer: number,
    length: number
  ) => {
    const snapshot = reader.read(memory, pointer, length);

    if (!(snapshot instanceof Error))
      capture?.(memory, pointer, length, snapshot.simMs);

    return snapshot;
  };

  /** Reads the latest tick's frame (T-165). */
  const readSnapshot = (alpha: number) => session.frame(alpha, readTickFrame);

  /** The same with the tick fraction in `cells` (T-340: no double crosses the call). */
  const readSnapshotAt = (block: TimeBlock) =>
    session.frameAt(block, reader.read);

  /** The events of `snapshot` that no earlier snapshot reported (a shared empty list when there are none). */
  const freshEvents = (snapshot: RenderSnapshot) => {
    const fresh = freshEventsAfter(snapshot.events, lastEventId);

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call in the lower tiers (T-331)
    for (let at = 0; at < fresh.length; at += 1) {
      const event = fresh[at];

      if (event !== undefined && event.id > lastEventId) {
        lastEventId = event.id;
      }
    }

    return fresh;
  };

  /** Simulates one tick with the inputs the source gives for it; returns the failure, if any. */
  const stepOnce = (): Error | undefined => {
    if (latest instanceof Error) {
      return latest;
    }

    const next = session.tick() + 1;
    const failure = session.step(next, inputs(latest, next));

    if (failure !== undefined) {
      return failure;
    }

    const snapshot = readSnapshot(0);

    if (snapshot instanceof Error) {
      return snapshot;
    }

    latest = snapshot;
    ticksRun += 1;
    reportTick(freshEvents(snapshot), snapshot);
  };

  /**
   * Adds wall-clock time: simulates the whole ticks it makes, then writes the snapshot with the tick fraction
   * left. Returns the snapshot to draw, or the failure that stopped the match.
   */
  const advanceBlock = (block: TimeBlock) => {
    // `Math.max(0, x)` as a comparison (the builtin boxes its arguments in Maglev code, T-400).
    if (block.deltaMs > 0) {
      fed[0] += block.deltaMs;
    }

    const ticks = loop.advanceBlock(block);

    for (let tick = 0; tick < ticks; tick += 1) {
      const failure = stepOnce();

      if (failure !== undefined) {
        return failure;
      }
    }

    latest = readSnapshotAt(block);
    framesDrawn += 1;

    return latest;
  };

  /** Scratch time cells for {@link advance}. */
  const own = createTimeBlock();

  /** {@link advanceBlock} for a caller that has the milliseconds as a number (tests). */
  const advance = (deltaMs: number) => {
    own.deltaMs = deltaMs;

    return advanceBlock(own);
  };

  // The state at tick 0 is a snapshot too: the renderer has something to draw before the first tick.
  latest = readSnapshot(0);

  if (!(latest instanceof Error)) {
    reportTick(freshEvents(latest), latest);
  }

  /** The latest snapshot, or the failure that stopped the match. */
  const current = () => latest;

  /** Counters for the browser test. */
  const stats = () => ({ fedMs: fed[0], framesDrawn, ticksRun });

  return {
    advance,
    advanceBlock,
    /** The milliseconds fed so far, as a cell. */
    fedMs: fed,
    latest: current,
    stats
  };
};
