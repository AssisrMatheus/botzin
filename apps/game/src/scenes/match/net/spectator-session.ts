// spec: docs/specs/networking/classic-directory.md#live-spectators
import type { ContentKeys } from '@botzin/snapshot/snapshot';
import type { RenderSnapshot } from '@botzin/snapshot/types';

import type { SimDriver } from '../sim/sim-loop.ts';
import type { SimSession } from '../sim/sim-wasm.ts';
import type { TickReport } from '../sim/tick-driver.ts';

import { createFrameReader, freshEventsAfter } from '../sim/frame-reader.ts';

/**
 * Renders a local simulation driven exclusively by the player peers' accepted state and inputs. `look`, when given, is
 * called once per newly presented tick with its snapshot (the camera's mouse look, `CameraRig.routeLook`).
 */
export const createSpectatorDriver = (
  session: SimSession,
  keys: ContentKeys,
  onTick: (report: TickReport) => void,
  look?: (snapshot: RenderSnapshot) => void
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
        // The spectator's mouse look, once per new tick, like the player's input source; nothing it returns reaches the sim.
        look?.(latest);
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
