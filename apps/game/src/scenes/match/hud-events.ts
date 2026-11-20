// spec: docs/specs/ui/hud.md#events
// ADR 0040
// The match HUD's events, derived where the sim's tick reaches the shell (the sim glue), never in the UI. The sim
// reports values per tick (`RenderSnapshot.hud`); the HUD must not follow them per frame (owner, T-403). This module
// watches the tick's HUD values and emits an event only when one changes in a way the HUD cannot follow on its own: the
// charge starts rising (with its rate, so the power bar tweens to the clamp on its own clock), the charge rests, the
// turn clock is set (it then counts down on its own, as the original's `GuiClockHud` does), the mounted weapon's name is
// due. Nothing here changes a sim rule or value: it compares a tick with the one before. No object is made per tick:
// each event is one object reused, so a listener copies what it keeps (`GameEvent`).
import type { HudEvent, MatchHud } from '../../shell/game-bus.ts';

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

/** The values of the last tick seen. */
type Last = {
  charging: boolean;
  clock: null | number;
  power: number;
  ratePerMs: number;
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
    charging: false,
    clock: null,
    power: 0,
    ratePerMs: 0,
    simMs: 0,
    started: false,
    weaponNameUntilMs: undefined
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

  return {
    /**
     * Reads one tick's HUD values and emits what changed.
     * @param match the tick's HUD values
     */
    tick: (match: MatchHud) => {
      if (!last.started) {
        // The first tick: the HUD starts from these values.
        last.started = true;
        chargeEnd.power = match.power;
        emit(chargeEnd);
        clockSet.remainingMs = match.clockRemainingMs;
        emit(clockSet);
      } else {
        const elapsed = match.simMs - last.simMs;

        charge(match.power, elapsed);
        turnClock(match.clockRemainingMs, elapsed);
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
