// Feeds the bus the match HUD once per simulation tick without making an object per tick (T-331). The tick's values are
// written into one scratch `MatchHud`; the bus copies it only when something the HUD draws changed, and writes the
// per-tick values (`LiveMatch`) in place. The engine calls `tick` where it used to dispatch a spread `toMatchHud`.
import type { GameBus } from '../../shell/game-bus.ts';
import type { HudFeed } from './match-hud.ts';
import type { TickReport } from './sim/tick-driver.ts';

import { emptyMatchHud, fillMatchHud } from './match-hud.ts';

/** Creates the feed for one bus; `hudFeed` is `createHudWiring().onTick` (the crosshair and lag icon). */
export const createMatchHudFeed = ({
  bus,
  hudFeed
}: {
  readonly bus: GameBus;
  readonly hudFeed: (report: TickReport) => HudFeed;
}) => {
  // WHY: a full literal keeps the number fields double fields (docs/research/hud-allocation.md).
  const scratch = emptyMatchHud();
  /** The dispatched action, reused: its `match` is the scratch, which the bus copies on a change. */
  const action = { match: scratch, type: 'match/update' } as const;

  return {
    /** Reads one tick report into the HUD and tells the bus. `playerList` is `controls.view().playerList`. */
    tick: (report: TickReport, playerList: boolean) => {
      fillMatchHud(
        scratch,
        report,
        bus.getState().match,
        playerList,
        hudFeed(report)
      );
      bus.dispatch(action);
    }
  };
};
