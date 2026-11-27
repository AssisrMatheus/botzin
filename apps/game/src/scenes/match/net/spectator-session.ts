// spec: docs/specs/networking/classic-directory.md#live-spectators
import type { ContentKeys } from '@botzin/snapshot/snapshot';

import type { SimDriver } from '../sim/sim-loop.ts';
import type { SimSession } from '../sim/sim-wasm.ts';
import type { TickReport } from '../sim/tick-driver.ts';

import { createFrameReader, freshEventsAfter } from '../sim/frame-reader.ts';

/** Renders a local simulation driven exclusively by the player peers' accepted state and inputs. */
export const createSpectatorDriver = (
  session: SimSession,
  keys: ContentKeys,
  onTick: (report: TickReport) => void
): SimDriver => {
  const reader = createFrameReader(keys);
  const fedMs: [number] = [0];
  let latest = session.frame(0, reader.read);
  let shown = -1;
  let lastEvent = 0;
  let framesDrawn = 0;
  let elapsed = 0;
  return {
    /** Advances the presentation clock between received simulation ticks. */
    advanceBlock: (block) => {
      const tick = session.tick();
      elapsed = tick === shown ? elapsed + block.deltaMs : 0;
      block.alpha = Math.min(1, elapsed / session.tickMs);
      latest = session.frameAt(block, reader.read);
      if (!(latest instanceof Error) && tick !== shown) {
        const events = freshEventsAfter(latest.events, lastEvent);
        for (const event of events) lastEvent = Math.max(lastEvent, event.id);
        onTick({ events, snapshot: latest });
        shown = tick;
      }
      fedMs[0] += block.deltaMs;
      framesDrawn++;
      return latest;
    },
    fedMs,
    /** Returns the newest locally rendered simulation frame. */
    latest: () => latest,
    /** Reports the ticks presented without claiming a player seat. */
    stats: () => ({ fedMs: fedMs[0], framesDrawn, ticksRun: session.tick() })
  };
};
