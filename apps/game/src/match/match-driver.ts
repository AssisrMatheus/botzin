// The match driver (T-059): the fixed-tick loop around one simulation session. It turns wall-clock time into ticks
// (`fixed-loop.ts`), gives each tick the inputs the input source reports, reads each snapshot back through
// the frame reader (`frame-reader.ts`, T-165), and hands the renderer the latest snapshot to interpolate (ADR 0006, 0010, 0011). It holds
// no game rule (INV-STRUCTURE-005): phase, clock, damage and turn order all come out of the simulation.
import type { ContentKeys } from '@botzin/snapshot/snapshot';
import type { EventView, RenderSnapshot } from '@botzin/snapshot/types';

import { SnapshotError } from '@botzin/snapshot/snapshot';

import type { SimSession } from './sim-wasm.ts';
import type { ClientInput } from './tick-inputs.ts';

import { createFixedLoop } from './fixed-loop.ts';
import { createFrameReader, freshEventsAfter } from './frame-reader.ts';
import { encodeTickInputs } from './tick-inputs.ts';

/** Where each tick's inputs come from: the snapshot of the tick just simulated, and the tick to simulate next. */
export type InputSource = (
  snapshot: RenderSnapshot,
  nextTick: number
) => readonly ClientInput[];

/** What one simulated tick produced. */
export type TickReport = {
  /** Events not reported before (the tail of an unchanged snapshot repeats the previous events). */
  readonly events: readonly EventView[];
  readonly snapshot: RenderSnapshot;
};

/** Creates the driver over a session, the content keys of its snapshot reader and an input source. */
export const createMatchDriver = ({
  inputs,
  keys,
  onTick,
  session
}: {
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
  let fedMs = 0;
  let framesDrawn = 0;
  let ticksRun = 0;

  /** Writes the frame of the latest tick and reads it in place (T-165: nothing is copied or decoded per tick). */
  const readSnapshot = (alpha: number) => session.frame(alpha, reader.read);

  /** The events of `snapshot` that no earlier snapshot reported (a shared empty list when there are none). */
  const freshEvents = (snapshot: RenderSnapshot) => {
    const fresh = freshEventsAfter(snapshot.events, lastEventId);

    for (const event of fresh) {
      lastEventId = Math.max(lastEventId, event.id);
    }

    return fresh;
  };

  /** Simulates one tick with the inputs the source gives for it; returns the failure, if any. */
  const stepOnce = (): Error | undefined => {
    if (latest instanceof Error) {
      return latest;
    }

    const next = session.tick() + 1;
    const failure = session.step(encodeTickInputs(next, inputs(latest, next)));

    if (failure !== undefined) {
      return failure;
    }

    const snapshot = readSnapshot(0);

    if (snapshot instanceof Error) {
      return snapshot;
    }

    latest = snapshot;
    ticksRun += 1;
    onTick({
      events: freshEvents(snapshot),
      snapshot
    });
  };

  /**
   * Adds wall-clock time: simulates the whole ticks it makes, then writes the snapshot with the tick fraction
   * left. Returns the snapshot to draw, or the failure that stopped the match.
   */
  const advance = (deltaMs: number) => {
    fedMs += Math.max(0, deltaMs);

    const { alpha, ticks } = loop.advance(deltaMs);

    for (let tick = 0; tick < ticks; tick += 1) {
      const failure = stepOnce();

      if (failure !== undefined) {
        return failure;
      }
    }

    latest = readSnapshot(alpha);
    framesDrawn += 1;

    return latest;
  };

  // The state at tick 0 is a snapshot too: the renderer has something to draw before the first tick.
  latest = readSnapshot(0);

  if (!(latest instanceof Error)) {
    onTick({
      events: freshEvents(latest),
      snapshot: latest
    });
  }

  /** The latest snapshot, or the failure that stopped the match. */
  const current = () => latest;

  /** Counters for the browser test. */
  const stats = () => ({ fedMs, framesDrawn, ticksRun });

  return {
    advance,
    latest: current,
    stats
  };
};
