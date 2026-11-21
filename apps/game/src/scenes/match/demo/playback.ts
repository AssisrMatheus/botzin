// spec: docs/specs/game/scenes/match.md#recording-and-demo-playback
import type { ContentKeys } from '@botzin/snapshot/snapshot';
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { SnapshotError } from '@botzin/snapshot/snapshot';

import type { TimeBlock } from '../sim/fixed-loop.ts';
import type { SimDriver } from '../sim/sim-loop.ts';
import type { TickReport } from '../sim/tick-driver.ts';
import type { DemoFrame } from './recording.ts';

import { createFrameReader, freshEventsAfter } from '../sim/frame-reader.ts';

/** Drives the same snapshot and event consumers as a live match, using the captured timeline. */
export const createDemoDriver = ({
  complete,
  frames,
  keys,
  onTick,
  tickMs
}: {
  readonly complete: () => void;
  readonly frames: readonly DemoFrame[];
  readonly keys: ContentKeys;
  readonly onTick: (report: TickReport) => void;
  readonly tickMs: number;
}) => {
  const reader = createFrameReader(keys);
  const fedMs: [number] = [0];
  const report: { events: TickReport['events']; snapshot: RenderSnapshot } = {
    events: [],
    snapshot: undefined as unknown as RenderSnapshot
  };
  let cursor = 0;
  let framesDrawn = 0;
  let lastEvent = 0;
  let finished = false;
  let currentFrame: DemoFrame | undefined;
  let latest: Error | (RenderSnapshot & { alpha: number }) = new SnapshotError(
    'empty demo'
  );
  const duration = (frames.at(-1)?.ms ?? 0) + tickMs;

  /** Reports the recorded events once and keeps the frame for interpolation between ticks. */
  const show = (frame: DemoFrame) => {
    const snapshot = reader.read(frame.bytes, 0, frame.bytes.byteLength);

    if (snapshot instanceof Error) {
      latest = snapshot;

      return;
    }
    // The reader owns its snapshot. The replay owns one shallow view of this tick and only changes its draw fraction.
    latest = { ...snapshot, alpha: 0 };
    currentFrame = frame;
    report.events = freshEventsAfter(snapshot.events, lastEvent);
    report.snapshot = snapshot;

    for (const event of report.events)
      lastEvent = Math.max(lastEvent, event.id);
    onTick(report);
  };

  /** Presents every frame whose timestamp the playback clock has reached. */
  const showDue = () => {
    let next = frames[cursor];

    while (next !== undefined && next.ms <= fedMs[0]) {
      show(next);
      if (latest instanceof Error) break;
      cursor += 1;
      next = frames[cursor];
    }
  };

  /** Advances by scaled playback time and draws the tick fraction left after the last frame. */
  const advanceBlock = (block: TimeBlock) => {
    if (latest instanceof Error || finished) return latest;
    if (block.deltaMs <= 0) return latest;
    fedMs[0] = Math.min(duration, fedMs[0] + block.deltaMs);
    showDue();
    if (latest instanceof Error || currentFrame === undefined) return latest;

    block.alpha = Math.min(0.999_999, (fedMs[0] - currentFrame.ms) / tickMs);
    latest.alpha = block.alpha;
    framesDrawn += 1;

    if (fedMs[0] >= duration) {
      finished = true;
      complete();
    }

    return latest;
  };

  showDue();

  return {
    advanceBlock,
    fedMs,
    /** The frame the match last presented. */
    latest: () => latest,
    /** Playback counters for the match seam. */
    stats: () => ({ fedMs: fedMs[0], framesDrawn, ticksRun: cursor })
  } satisfies SimDriver;
};
