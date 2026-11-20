// spec: docs/specs/ui/hud.md#events
// ADR 0040
// The match HUD's events, derived where the sim's tick reaches the shell (the sim glue), never in the UI. The sim
// reports values per tick (`RenderSnapshot.hud`); the HUD must not follow them per frame (owner, T-403). This module
// watches the tick's HUD values and emits an event only when one changes in a way the HUD cannot follow on its own: the
// charge starts rising (with its rate, so the power bar tweens to the clamp on its own clock), the charge rests, the
// turn clock is set (it then counts down on its own, as the original's `GuiClockHud` does), the mounted weapon's name is
// due, the aim the HUD shows changes (T-421). Nothing here changes a sim rule or value: it compares a tick with the one
// before. No object is made per tick: each event is one object reused, so a listener copies what it keeps (`GameEvent`).
import type { AimValues, HudEvent, MatchHud } from '../../shell/game-bus.ts';

import { aimAngle, aimDirection } from '../../shell/match-hud/hud-rules.ts';

/** A writable copy of one event's type, for the reused event objects. */
type Scratch<Type extends HudEvent['type']> = {
  -readonly [Key in keyof Extract<HudEvent, { type: Type }>]: Extract<
    HudEvent,
    { type: Type }
  >[Key];
};

/**
 * The charge's clamp: `power = min(power + statePowerRate x dt, 1)` (`packages/sim/src/image.rs` `update`,
 * `bin:0x4d51f0`, `bin:0x432bc0`). A rising charge ends at 1 unless it is released first.
 */
export const CHARGE_CLAMP = 1;

/** Milliseconds a sim clock may differ from the countdown of the tick before and still be the same countdown. */
const CLOCK_SLACK_MS = 1;

/** A relative change of the charge rate that counts as a new rate (a rollback correction, another weapon). */
const RATE_SLACK = 1e-3;

/** The active bot's aim and whose it is, as the match feed writes it (`match-hud.ts` `AimTick`). */
export type AimInput = AimValues & { readonly botId: number };

/**
 * The tenth of a degree the HUD shows a value at (`"%4.1f"`, `bin:0x4e2ea0`): two values in one tenth show one text.
 * @param degrees the value in degrees
 * @returns the value in whole tenths
 */
const tenths = (degrees: number) => Math.round(degrees * 10);

/** The values of the last tick seen. */
type Last = {
  /** The aim's bot, pitch and yaw on the last tick, and whether it moved on that tick. */
  aimBot: number;
  aimMoved: boolean;
  aimPitch: number;
  aimYaw: number;
  charging: boolean;
  clock: null | number;
  power: number;
  ratePerMs: number;
  /** The last aim sent, in radians and in the tenths the HUD shows. */
  sentAngle: number;
  sentDirection: number;
  sentPitch: number;
  sentYaw: number;
  simMs: number;
  started: boolean;
  weaponNameUntilMs: number | undefined;
};

/**
 * Creates the edge detector of one match. `tick` is called once per simulation tick with the HUD values the feed has
 * just written (the match feed's scratch), after the bus has them.
 * @param emit the bus's `emit`
 * @returns the detector
 */
export const createHudEvents = (emit: (event: HudEvent) => void) => {
  const last: Last = {
    aimBot: -1,
    aimMoved: false,
    aimPitch: 0,
    aimYaw: 0,
    charging: false,
    clock: null,
    power: 0,
    ratePerMs: 0,
    sentAngle: 0,
    sentDirection: 0,
    sentPitch: 0,
    sentYaw: 0,
    simMs: 0,
    started: false,
    weaponNameUntilMs: undefined
  };
  const aimSet: Scratch<'aim/set'> = {
    durationMs: 0,
    pitch: 0,
    type: 'aim/set',
    yaw: 0
  };
  const chargeStart: Scratch<'power/charge-start'> = {
    durationMs: 0,
    from: 0,
    to: CHARGE_CLAMP,
    type: 'power/charge-start'
  };
  const chargeEnd: Scratch<'power/charge-end'> = {
    power: 0,
    type: 'power/charge-end'
  };
  const clockSet: Scratch<'clock/set'> = {
    remainingMs: null,
    type: 'clock/set'
  };
  const nameShown: Scratch<'weapon/name-shown'> = {
    holdMs: 0,
    type: 'weapon/name-shown',
    weapon: ''
  };

  /**
   * Emits the charge's events: a start when it begins to rise or its rate changes, an end when it stops rising (at the
   * clamp, or released) or moves without rising (emptied at the shot, set by a rollback).
   * @param power this tick's charge
   * @param elapsed sim milliseconds since the tick before
   */
  const charge = (power: number, elapsed: number) => {
    const gain = power - last.power;

    if (gain > 0 && elapsed > 0 && power < CHARGE_CLAMP) {
      const ratePerMs = gain / elapsed;

      if (
        !last.charging ||
        Math.abs(ratePerMs - last.ratePerMs) > ratePerMs * RATE_SLACK
      ) {
        last.charging = true;
        last.ratePerMs = ratePerMs;
        chargeStart.from = power;
        chargeStart.durationMs = (CHARGE_CLAMP - power) / ratePerMs;
        emit(chargeStart);
      }
    } else if (last.charging || gain !== 0) {
      last.charging = false;
      chargeEnd.power = power;
      emit(chargeEnd);
    }
  };

  /**
   * Emits `clock/set` when the clock is not the countdown of the tick before: a turn starts, the shot sets it to 1 s,
   * the turn ends (null).
   * @param clock this tick's clock
   * @param elapsed sim milliseconds since the tick before
   */
  const turnClock = (clock: null | number, elapsed: number) => {
    const before = last.clock;
    const countedDown =
      before !== null &&
      clock !== null &&
      Math.abs(Math.max(0, before - elapsed) - clock) <= CLOCK_SLACK_MS;

    if (clock === before || countedDown) {
      return;
    }

    clockSet.remainingMs = clock;
    emit(clockSet);
  };

  /**
   * Sends the aim: the HUD moves from what it shows to it over `durationMs`.
   * @param aim the aim
   * @param durationMs the tick the change took, or 0 to set it at once
   */
  const sendAim = (aim: AimInput, durationMs: number) => {
    last.sentPitch = aim.pitch;
    last.sentYaw = aim.yaw;
    last.sentAngle = tenths(aimAngle(aim.pitch));
    last.sentDirection = tenths(aimDirection(aim.yaw));
    aimSet.durationMs = durationMs;
    aimSet.pitch = aim.pitch;
    aimSet.yaw = aim.yaw;
    emit(aimSet);
  };

  /**
   * Emits `aim/set` (T-421) when the aim the HUD shows changes: on a tick whose pitch or direction leaves the shown
   * tenth, over that tick; at once for another bot; and once with the exact value when the aim comes to rest inside a
   * tenth. The player's mouse turns the bot by any amount on any tick (`controls.ts` `mouseMove`; the sim adds the
   * `Move`'s angles and clamps only the pitch, `packages/sim/src/player_physics.rs` `look`), so there is no rate to
   * tween ahead with: each event names two known states, the shown value and this tick's (INV-UI-001).
   * @param aim this tick's aim
   * @param elapsed sim milliseconds since the tick before
   */
  const aimChange = (aim: AimInput, elapsed: number) => {
    const moved = aim.pitch !== last.aimPitch || aim.yaw !== last.aimYaw;

    if (aim.botId !== last.aimBot) {
      sendAim(aim, 0);
    } else if (moved) {
      // Degrees only on a tick the aim moved: a still aim costs two comparisons.
      if (
        tenths(aimAngle(aim.pitch)) !== last.sentAngle ||
        tenths(aimDirection(aim.yaw)) !== last.sentDirection
      ) {
        sendAim(aim, elapsed);
      }
    } else if (
      last.aimMoved &&
      (aim.pitch !== last.sentPitch || aim.yaw !== last.sentYaw)
    ) {
      sendAim(aim, 0);
    }

    last.aimBot = aim.botId;
    last.aimMoved = moved;
    last.aimPitch = aim.pitch;
    last.aimYaw = aim.yaw;
  };

  return {
    /**
     * Reads one tick's HUD values and emits what changed.
     * @param match the tick's HUD values
     * @param aim the tick's aim (the match feed's `AimTick`)
     */
    tick: (match: MatchHud, aim: AimInput) => {
      if (!last.started) {
        // The first tick: the HUD starts from these values.
        last.started = true;
        chargeEnd.power = match.power;
        emit(chargeEnd);
        clockSet.remainingMs = match.clockRemainingMs;
        emit(clockSet);
        sendAim(aim, 0);
        last.aimBot = aim.botId;
        last.aimPitch = aim.pitch;
        last.aimYaw = aim.yaw;
      } else {
        const elapsed = match.simMs - last.simMs;

        charge(match.power, elapsed);
        turnClock(match.clockRemainingMs, elapsed);
        aimChange(aim, elapsed);
      }

      const until = match.weaponNameUntilMs;

      if (
        until !== undefined &&
        until !== last.weaponNameUntilMs &&
        match.weapon !== null &&
        until > match.simMs
      ) {
        nameShown.weapon = match.weapon;
        nameShown.holdMs = until - match.simMs;
        emit(nameShown);
      }

      last.power = match.power;
      last.clock = match.clockRemainingMs;
      last.simMs = match.simMs;
      last.weaponNameUntilMs = until;
    }
  };
};

/** The detector's type. */
export type HudEvents = ReturnType<typeof createHudEvents>;
