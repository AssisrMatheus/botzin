// The match driver for a rollback match (T-066): the fixed-tick loop around one rollback session. Like
// `tick-driver.ts` it turns wall-clock time into ticks and reads each snapshot back through the frame reader (T-165); in
// addition it moves bytes: the local input in, the peer's messages in, the message to send out. Prediction, rollback,
// input delay and the confirmed hashes are all inside the module, so no game rule is here (INV-STRUCTURE-005).
import type { ContentKeys } from '@botzin/snapshot/snapshot';
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { SnapshotError } from '@botzin/snapshot/snapshot';

import type { CaptureFrame } from '../demo/recording.ts';
import type { NetSession } from '../sim/sim-wasm.ts';
import type { InputSource, TickReport } from '../sim/tick-driver.ts';

import { createFixedLoop } from '../sim/fixed-loop.ts';
import { createFrameReader, freshEventsAfter } from '../sim/frame-reader.ts';

/** The module's code for a peer message it dropped because it did not parse: the match goes on. */
const MESSAGE_REJECTED = 11;

/** Creates the driver over a rollback session. `now` is a monotonic clock in milliseconds; `send` moves bytes out. */
export const createNetDriver = ({
  capture,
  inputs,
  keys,
  now,
  onTick,
  peers = [undefined],
  send,
  session
}: {
  readonly capture?: CaptureFrame | undefined;
  readonly inputs: InputSource;
  readonly keys: ContentKeys;
  readonly now: () => number;
  /** Called after every simulated tick, and after a received message that changed what the HUD shows. */
  readonly onTick: (report: TickReport) => void;
  /** The remote roster slots; an implicit peer preserves the direct two-player room API. */
  readonly peers?: readonly (number | undefined)[];
  /** Sends one message to the other peer (the unreliable channel); the module has already encoded it. */
  readonly send: (bytes: Uint8Array, slot?: number) => void;
  readonly session: NetSession;
}) => {
  const loop = createFixedLoop(session.tickMs);
  const reader = createFrameReader(keys);
  let lastEventId = 0;
  let latest: Error | RenderSnapshot = new SnapshotError('no snapshot yet');
  let lastAlpha = 0;
  let fedMs = 0;
  let framesDrawn = 0;
  let ticksRun = 0;
  let stalledFrames = 0;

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

  /** The events of `snapshot` that no earlier snapshot reported (a shared empty list when there are none). */
  const freshEvents = (snapshot: RenderSnapshot) => {
    const fresh = freshEventsAfter(snapshot.events, lastEventId);

    for (const event of fresh) {
      lastEventId = Math.max(lastEventId, event.id);
    }

    return fresh;
  };

  /** Reports a snapshot to the HUD side. */
  const report = (snapshot: RenderSnapshot) => {
    onTick({
      events: freshEvents(snapshot),
      snapshot
    });
  };

  /** Sends the message the module has ready, if any (every step, every received message, and a heartbeat). */
  const flush = () => {
    const time = now();
    for (const slot of peers) {
      const message = session.outgoing(time, slot);
      if (message instanceof Error) return message;
      if (message !== undefined) send(message, slot);
    }
  };

  /** Simulates one tick if the module can advance; returns the failure, or `'stalled'`. */
  const stepOnce = () => {
    if (latest instanceof Error) {
      return latest;
    }

    // Asking first keeps a scripted or sampled input from being consumed by a step that does not run.
    if (!session.ready()) {
      return 'stalled' as const;
    }

    const next = session.tick() + 1;
    const outcome = session.step(now(), inputs(latest, next));

    if (outcome instanceof Error || outcome === 'stalled') {
      return outcome;
    }

    const snapshot = readSnapshot(0);

    if (snapshot instanceof Error) {
      return snapshot;
    }

    latest = snapshot;
    ticksRun += 1;
    report(snapshot);

    return flush();
  };

  /**
   * Adds wall-clock time: runs the whole ticks it makes (stopping at a stall; the rest of the time is dropped, never
   * replayed), then writes the snapshot with the tick fraction left. Returns the snapshot to draw, or the failure that
   * stopped the match.
   */
  const advance = (deltaMs: number) => {
    fedMs += Math.max(0, deltaMs);

    const { alpha, ticks } = loop.advance(deltaMs);

    for (let tick = 0; tick < ticks; tick += 1) {
      const outcome = stepOnce();

      if (outcome === 'stalled') {
        stalledFrames += 1;

        break;
      }

      if (outcome !== undefined) {
        latest = outcome;

        return outcome;
      }
    }

    lastAlpha = alpha;
    latest = readSnapshot(alpha);
    framesDrawn += 1;

    // A heartbeat while stalled keeps the acknowledgements and the delay signals flowing.
    const failure = flush();

    return failure ?? latest;
  };

  /**
   * Hands over one message from the other peer. A rollback it causes changes the latest state, so the snapshot and the
   * HUD are refreshed. A message the module drops as damaged is returned (and logged by the caller) but is not fatal.
   */
  const receive = (bytes: Uint8Array, slot?: number) => {
    const failure = session.receive(now(), bytes, slot);

    if (failure !== undefined) {
      if (failure.reason !== MESSAGE_REJECTED) {
        latest = failure;
      }

      return failure;
    }

    const snapshot = readSnapshot(lastAlpha);

    if (snapshot instanceof Error) {
      latest = snapshot;

      return snapshot;
    }

    latest = snapshot;
    report(snapshot);

    return flush();
  };

  // The state at tick 0 is a snapshot too: the renderer has something to draw before the first tick.
  latest = readSnapshot(0);

  if (!(latest instanceof Error)) {
    report(latest);
  }

  /** The latest snapshot, or the failure that stopped the match. */
  const current = () => latest;

  /** Counters for the browser test. */
  const stats = () => ({ fedMs, framesDrawn, stalledFrames, ticksRun });

  /**
   * Reads the latest state again after the session changed outside a step or a message (a resume hand-over merged,
   * spec: match.md, "Reconnecting"), and reports it to the HUD side. Returns it, or the failure.
   */
  const refresh = () => {
    latest = readSnapshot(lastAlpha);

    if (!(latest instanceof Error)) {
      report(latest);
    }

    return latest;
  };

  return { advance, latest: current, receive, refresh, stats };
};
