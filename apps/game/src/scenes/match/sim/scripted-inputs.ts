// Scripted trigger for the browser test (T-059): hold the trigger for a few ticks in the active phase, release it,
// and stop after N shots. It reads the phase the simulation reported and decides nothing about the rules: which
// client's trigger counts, and what a shot does, is the simulation's business (INV-STRUCTURE-005).
import type { EntityView, RenderSnapshot, Vec3 } from '@botzin/snapshot/types';

import { tabPlayersSlot } from '../controls.ts';
import {
  ACROSS_TOLERANCE,
  aidLanding,
  aimDelta,
  CLOCK_RESERVE_MS,
  createAimer,
  FLAT_TICKS,
  MAX_AID_HOLD_TICKS,
  MAX_ELEVATION,
  OVERSHOOT_GAIN,
  RAISE_STEP,
  SHORT_METRES,
  steer,
  TURN_WAIT_TICKS
} from './scripted-aim.ts';
import { PATH_MAX_SAMPLES, PATH_SAMPLE_FLOATS } from './sim-wasm.ts';

/** What a scripted shot was aimed with: the charge, where both bots stood and which bot fired. */
type Shot = {
  readonly enemy: Vec3;
  readonly hold: number;
  readonly shooter: Vec3;
  readonly shooterId: number;
};

/** The aim point on a bot: its origin is at the feet, so the shot aims 1 unit up (the bot's box is 1.5 high). */
const BODY_HEIGHT = 1;

/**
 * The bots of a turn (T-153): the shooter is the bot the turn client controls (the camera follows it until a shell
 * flies, `render.rs` `camera`), and the target the live enemy with the least health, then the nearest, then the lowest
 * id, so a client's two bots wear one enemy down. `null` while either is missing.
 */
export const turnBots = (snapshot: RenderSnapshot) => {
  const turnClient = snapshot.hud.turnClient;

  if (turnClient === null) {
    return null;
  }

  const team = turnClient + 1;
  const bots = snapshot.entities.filter(
    (entity) => entity.kind === 'bot' && entity.life === 'alive'
  );
  const followed = bots.find(
    (bot) => bot.id === snapshot.camera.follow && bot.team === team
  );
  const shooter = followed ?? bots.find((bot) => bot.team === team);

  if (shooter === undefined) {
    return null;
  }

  /** The order of preference among enemies. */
  const rank = (a: EntityView, b: EntityView) =>
    a.health - b.health ||
    Math.hypot(
      a.curr.position[0] - shooter.curr.position[0],
      a.curr.position[1] - shooter.curr.position[1]
    ) -
      Math.hypot(
        b.curr.position[0] - shooter.curr.position[0],
        b.curr.position[1] - shooter.curr.position[1]
      ) ||
    a.id - b.id;
  const target = bots.filter((bot) => bot.team !== team).toSorted(rank)[0];

  return target === undefined ? null : { shooter, target };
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
  shots,
  trajectory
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
  /**
   * With `aim`: the trajectory aid's path of the turn client's bot now (`botzin_sim_trajectory`, T-156), written into
   * the buffer, returning the sample count. When given, the script steers and releases by the aid instead of the
   * landing feedback loop.
   */
  readonly trajectory?: (target: Float32Array) => number;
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
  /** Aid mode: the path buffer, the bots of this shot, the turn awaited and the learned overshoot per shooter. */
  const path =
    trajectory === undefined || !aim
      ? undefined
      : new Float32Array(PATH_MAX_SAMPLES * PATH_SAMPLE_FLOATS);
  const overshoot = new Map<number, number>();
  let aidShot: null | Shot = null;
  let lookOut = { pitch: 0, yaw: 0 };
  /** The bot's heading and elevation when the script last turned it, until the turn shows; null when none is awaited. */
  let turnSent: null | { pitch: number; yaw: number } = null;
  let turnWait = 0;
  let lastAlong = -Infinity;
  let flat = 0;
  /** The charge of the shot being aimed, in ticks. */
  const charge = () => (aim ? holdNext : holdTicks);

  /** Reads the landings of this script's shells (confirmed explosions) and the bots' places. */
  const observe = (snapshot: RenderSnapshot) => {
    const bots = turnBots(snapshot);

    if (bots !== null && !pending && path === undefined) {
      const { shooter, target: other } = bots;
      const target = aimer.target(other.curr.position);

      aimNext = aimDelta(shooter.curr, target);
      holdNext = aimer.hold(shooter.curr.position, target);
      here = {
        // Copies: the reader's records are rewritten in place each tick (`frame-reader.ts`, T-331), and this shot is
        // read ticks later.
        enemy: [...other.curr.position] as Vec3,
        hold: holdNext,
        shooter: [...shooter.curr.position] as Vec3,
        shooterId: shooter.id
      };
    }

    for (const event of snapshot.events) {
      if (event.id <= lastEventId || !event.confirmed) {
        continue;
      }
      lastEventId = event.id;

      if (pending && event.event.kind === 'explosion' && shot !== null) {
        pending = false;

        if (path === undefined) {
          aimer.landed(
            shot.shooter,
            event.event.position,
            shot.enemy,
            shot.hold
          );
        } else {
          // Landed long by `along` metres: the next shot of this bot releases that much earlier (by a share).
          const { along } = steer(
            shot.shooter,
            shot.enemy,
            event.event.position
          );
          const learned = overshoot.get(shot.shooterId) ?? 0;

          overshoot.set(
            shot.shooterId,
            Math.max(-40, Math.min(40, learned + OVERSHOOT_GAIN * along))
          );
        }
      }
    }
  };

  /**
   * One tick of an aid-guided charge: turns the shot onto the target's bearing, one turn at a time (the next waits until
   * the bot's heading shows the last), and returns whether to keep holding the trigger.
   */
  const aidHold = (snapshot: RenderSnapshot) => {
    const bots = turnBots(snapshot);

    if (bots === null || path === undefined || trajectory === undefined) {
      return false;
    }

    const { shooter, target } = bots;

    if (held === 1) {
      const aimPoint: Vec3 = [
        target.curr.position[0],
        target.curr.position[1],
        target.curr.position[2] + BODY_HEIGHT
      ];

      aidShot = {
        enemy: aimPoint,
        hold: 0,
        shooter: [...shooter.curr.position] as Vec3,
        shooterId: shooter.id
      };
      lookOut = aimDelta(shooter.curr, aimPoint);
      turnSent = { pitch: shooter.curr.pitch, yaw: shooter.curr.yaw };
      turnWait = 0;
      lastAlong = -Infinity;
      flat = 0;

      return true;
    }

    if (aidShot === null) {
      return false;
    }

    if (held >= MAX_AID_HOLD_TICKS) {
      return false;
    }

    const clock = snapshot.hud.clockRemainingMs;

    if (clock !== null && clock < CLOCK_RESERVE_MS) {
      return false;
    }

    if (turnSent !== null) {
      turnWait += 1;

      if (
        shooter.curr.yaw === turnSent.yaw &&
        shooter.curr.pitch === turnSent.pitch &&
        turnWait < TURN_WAIT_TICKS
      ) {
        return true;
      }

      turnSent = null;
      flat = 0;
      lastAlong = -Infinity;
    }

    const count = trajectory(path);
    const landing = aidLanding(path, count, aidShot.enemy[2]);

    if (landing === null) {
      return true;
    }

    const aim = steer(shooter.curr.position, aidShot.enemy, landing);

    // The landing stops moving out: full power, or the shell ends on something near (a slope, a static).
    flat = aim.along <= lastAlong + 0.01 ? flat + 1 : 0;
    lastAlong = aim.along;
    const stuck = flat >= FLAT_TICKS && aim.along < -SHORT_METRES;
    const raise = stuck && shooter.curr.pitch < MAX_ELEVATION;

    if (Math.abs(aim.across) > ACROSS_TOLERANCE || raise) {
      // Move pitch is positive downwards (T-152): a raise is negative.
      lookOut = { pitch: raise ? -RAISE_STEP : 0, yaw: aim.yaw };
      turnSent = { pitch: shooter.curr.pitch, yaw: shooter.curr.yaw };
      turnWait = 0;

      return true;
    }

    return aim.along < -(overshoot.get(shooter.id) ?? 0) && flat < FLAT_TICKS;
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
      held = 0;

      return false;
    }

    if (!inActive) {
      inActive = true;
      episodes += 1;
    }

    if (episodes <= idleTurns || fired >= shots || released) {
      return false;
    }

    if (path !== undefined) {
      held += 1;

      if (aidHold(snapshot)) {
        return true;
      }
    } else if (held < charge()) {
      held += 1;

      return true;
    }

    held = 0;
    fired += 1;
    released = true;
    pending = aim;
    shot = path === undefined ? here : aidShot;

    return false;
  };

  /**
   * The Move yaw and pitch for the next tick: the turn towards the enemy on the first tick of an own active phase that
   * may fire, zero otherwise (with `aim` off, always zero).
   */
  const look = (snapshot: RenderSnapshot) => {
    const zero = { pitch: 0, yaw: 0 };

    if (path !== undefined) {
      const out = lookOut;

      lookOut = zero;

      return out;
    }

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
