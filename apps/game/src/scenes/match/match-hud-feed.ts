// Feeds the bus the match HUD once per simulation tick without making an object per tick (T-331). The tick's values are
// written into one scratch `MatchHud`; the bus copies it only when something the HUD draws changed, and writes the
// per-tick values (`LiveMatch`) in place. The engine calls `tick` where it used to dispatch a spread `toMatchHud`. The
// HUD's events (`hud-events.ts`) are derived here, after the bus has the tick, and emitted on change only.
import type { GameBus } from '../../shell/game-bus.ts';
import type { HudFeed } from './match-hud.ts';
import type { TickReport } from './sim/tick-driver.ts';

import { createHudEvents } from './hud-events.ts';
import { AimTick, emptyMatchHud, fillMatchHud } from './match-hud.ts';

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
  /** The active bot's aim, written in place each tick (T-421); the bus keeps it in `live`, the events read it. */
  const aim = new AimTick();
  /** The dispatched action, reused: its `match` is the scratch, which the bus copies on a change. */
  const action = { aim, match: scratch, type: 'match/update' } as const;
  // spec: docs/specs/ui/hud.md#events
  // The HUD's events, derived here from tick to tick (ADR 0040): the HUD never follows a per-tick value.
  const events = createHudEvents(bus.emit);
  let hasTick = false;

  return {
    /** Updates the camera-dependent crosshair on a draw between simulation ticks. */
    frameCrosshair: (value: HudFeed['crosshair']) => {
      if (hasTick && scratch.crosshair !== value) {
        scratch.crosshair = value;
        bus.dispatch(action);
      }
    },
    /** Reads one tick report into the HUD and tells the bus. `playerList` is `controls.view().playerList`. */
    tick: (report: TickReport, playerList: boolean) => {
      hasTick = true;
      fillMatchHud(
        scratch,
        report,
        bus.getState().match,
        playerList,
        hudFeed(report),
        aim
      );
      bus.dispatch(action);
      events.tick(scratch, aim);
    }
  };
};
