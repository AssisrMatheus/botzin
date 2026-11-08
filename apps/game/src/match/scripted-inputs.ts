// Scripted trigger for the browser test (T-059): hold the trigger for a few ticks in the active phase, release it,
// and stop after N shots. It reads the phase the simulation reported and decides nothing about the rules: which
// client's trigger counts, and what a shot does, is the simulation's business (INV-STRUCTURE-005).
import type { RenderSnapshot, Vec3 } from '@botzin/snapshot/types';

import { tabPlayersSlot } from './controls.ts';
import { aimDelta, createAimer } from './scripted-aim.ts';

/** What a scripted shot was aimed with: the charge and where both bots stood. */
type Shot = {
  readonly enemy: Vec3;
  readonly hold: number;
  readonly shooter: Vec3;
};

/**
 * Creates a trigger script that fires `shots` times, holding the trigger `holdTicks` ticks each time. With `client` set
 * (a rollback match, where each page plays one client) it waits for that client's turn, which the simulation reports
 * in the snapshot, so each page spends its shots on its own turn.
 */
export const createFireScript = ({
  aim = false,
  client,
  holdTicks,
  idleTurns = 0,
  shots
}: {
  /**
   * `aim=enemy` (T-153): turn towards the other client's bot on the first tick of each own active phase, and charge the
   * trigger for the ticks a feedback loop over the landings of the earlier shots gives (`scripted-aim.ts`). Off by default: the script then looks nowhere and holds `holdTicks`.
   */
  readonly aim?: boolean;
  readonly client?: number;
  readonly holdTicks: number;
  /** Own active phases to let the turn clock run out in before the first shot (a test of the clock; default 0). */
  readonly idleTurns?: number;
  readonly shots: number;
}) => {
  let inActive = false;
  let episodes = 0;
  let held = 0;
  let fired = 0;
  let released = false;
  let equippedTurn = -1;
  let equipPending = false;
  let ownTurns = 0;
  const aimer = createAimer();
  let holdNext = holdTicks;
  let shot: null | Shot = null;
  let lastEventId = -1;
  let pending = false;
  let aimedEpisode = 0;
  let here: null | Shot = null;
  let aimNext = { pitch: 0, yaw: 0 };
  /** The charge of the shot being aimed, in ticks. */
  const charge = () => (aim ? holdNext : holdTicks);

  /** Reads the landings of this script's shells (confirmed explosions) and the bots' places. */
  const observe = (snapshot: RenderSnapshot) => {
    const turnClient = snapshot.hud.turnClient;

    if (turnClient === null) {
      return;
    }

    const bots = snapshot.entities.filter(
      (entity) => entity.kind === 'bot' && entity.life === 'alive'
    );
    // A client's team is its id plus one (`match-setup.ts`).
    const mine = bots.find((bot) => bot.team === turnClient + 1);
    const other = bots.find((bot) => bot.team !== turnClient + 1);

    if (mine !== undefined && other !== undefined && !pending) {
      const target = aimer.target(other.curr.position);

      aimNext = aimDelta(mine.curr, target);
      holdNext = aimer.hold(mine.curr.position, target);
      here = {
        enemy: other.curr.position,
        hold: holdNext,
        shooter: mine.curr.position
      };
    }

    for (const event of snapshot.events) {
      if (event.id <= lastEventId || !event.confirmed) {
        continue;
      }
      lastEventId = event.id;

      if (pending && event.event.kind === 'explosion' && shot !== null) {
        pending = false;
        aimer.landed(shot.shooter, event.event.position, shot.enemy, shot.hold);
      }
    }
  };

  /**
   * The tray key a scripted player presses: slot 0 (`equipItem(0)`, `default.bind.cs`) once at the start of each turn, while
   * the turn client controls its bot. A bot spawns with nothing mounted (`script:base/server/weapon.cs:53` is the only
   * mount), so the script presses the key like a player does; the sim ignores it for any other client.
   */
  const equip = (snapshot: RenderSnapshot) => {
    if (
      snapshot.hud.phase !== 'starting' ||
      (client !== undefined && snapshot.hud.turnClient !== client)
    ) {
      return null;
    }

    if (snapshot.hud.turnNum !== equippedTurn) {
      equippedTurn = snapshot.hud.turnNum;
      ownTurns += 1;
      // From its second own turn a client with two live bots presses `Tab` (`tabPlayers`, `default.bind.cs:597`) first,
      // so its bots take turns firing (T-159); the equip key follows on the next tick.
      const mine = snapshot.entities.filter(
        (entity) =>
          entity.kind === 'bot' &&
          entity.life === 'alive' &&
          entity.team === (snapshot.hud.turnClient ?? -1) + 1
      );

      if (ownTurns >= 2 && mine.length >= 2) {
        equipPending = true;

        return tabPlayersSlot;
      }

      return 0;
    }

    if (equipPending) {
      equipPending = false;

      return 0;
    }

    return null;
  };

  /** The trigger state for the next tick, given the snapshot of the tick just simulated. */
  const next = (snapshot: RenderSnapshot) => {
    if (aim) {
      observe(snapshot);
    }

    if (
      snapshot.hud.phase !== 'active' ||
      (client !== undefined && snapshot.hud.turnClient !== client)
    ) {
      released = false;
      inActive = false;

      return false;
    }

    if (!inActive) {
      inActive = true;
      episodes += 1;
    }

    if (episodes <= idleTurns || fired >= shots || released) {
      return false;
    }

    if (held < charge()) {
      held += 1;

      return true;
    }

    held = 0;
    fired += 1;
    released = true;
    pending = aim;
    shot = here;

    return false;
  };

  /**
   * The Move yaw and pitch for the next tick: the turn towards the enemy on the first tick of an own active phase that
   * may fire, zero otherwise (with `aim` off, always zero).
   */
  const look = (snapshot: RenderSnapshot) => {
    const zero = { pitch: 0, yaw: 0 };

    if (
      !aim ||
      snapshot.hud.phase !== 'active' ||
      (client !== undefined && snapshot.hud.turnClient !== client) ||
      episodes <= idleTurns ||
      fired >= shots ||
      aimedEpisode === episodes
    ) {
      return zero;
    }
    aimedEpisode = episodes;

    return aimNext;
  };

  return { equip, look, next };
};
