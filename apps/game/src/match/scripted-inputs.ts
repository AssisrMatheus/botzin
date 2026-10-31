// Scripted trigger for the browser test (T-059): hold the trigger for a few ticks in the active phase, release it,
// and stop after N shots. It reads the phase the simulation reported and decides nothing about the rules: which
// client's trigger counts, and what a shot does, is the simulation's business (INV-STRUCTURE-005).
import type { RenderSnapshot } from '@botzin/snapshot/types';

/**
 * Creates a trigger script that fires `shots` times, holding the trigger `holdTicks` ticks each time. With `client` set
 * (a rollback match, where each page plays one client) it waits for that client's turn, which the simulation reports
 * in the snapshot, so each page spends its shots on its own turn.
 */
export const createFireScript = ({
  client,
  holdTicks,
  shots
}: {
  readonly client?: number;
  readonly holdTicks: number;
  readonly shots: number;
}) => {
  let held = 0;
  let fired = 0;
  let released = false;

  /** The trigger state for the next tick, given the snapshot of the tick just simulated. */
  const next = (snapshot: RenderSnapshot) => {
    if (
      snapshot.hud.phase !== 'active' ||
      (client !== undefined && snapshot.hud.turnClient !== client)
    ) {
      released = false;

      return false;
    }

    if (fired >= shots || released) {
      return false;
    }

    if (held < holdTicks) {
      held += 1;

      return true;
    }

    held = 0;
    fired += 1;
    released = true;

    return false;
  };

  return { next };
};
