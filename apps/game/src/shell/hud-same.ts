// "Did anything this HUD shows change?" for the per-tick match values (T-158). The match changes every simulation tick,
// and updating the HUD's bindings for a match that shows the same text is work the frame loop must not do (AGENTS.md:
// avoid per-frame and per-tick allocation). The container keeps the previous object while these return true
// (`bus-signals.ts` `createBusSignalWhere`).
import type { MatchHud } from './game-bus.ts';

import { botControlled, degrees } from './hud/classic-text.ts';
import { playerListSame } from './hud/player-list.ts';

/**
 * True when both print dialogs hold the same message and show or hide alike (T-168). `printShown`'s rule
 * (`print !== null && simMs < print.untilMs`) is written inline: a call with `simMs` is a double argument per call (T-331).
 */
const printsSame = (previous: MatchHud, next: MatchHud) => {
  const before = previous.prints;

  if (before !== next.prints) {
    return false;
  }

  const center = before?.center ?? null;
  const bottom = before?.bottom ?? null;

  return (
    (center !== null && previous.simMs < center.untilMs) ===
      (center !== null && next.simMs < center.untilMs) &&
    (bottom !== null && previous.simMs < bottom.untilMs) ===
      (bottom !== null && next.simMs < bottom.untilMs)
  );
};

/** True when both crosshair inputs draw the same (T-176). */
const crosshairSame = (previous: MatchHud, next: MatchHud) =>
  previous.crosshair?.firstPerson === next.crosshair?.firstPerson &&
  previous.crosshair?.mode === next.crosshair?.mode &&
  previous.crosshair?.targetHealth === next.crosshair?.targetHealth;

/** Whether each slot of two same-length trays draws alike; a loop, since `every` makes a closure per call (T-331). */
const traySlotsSame = (previous: MatchHud, next: MatchHud) => {
  for (let index = 0; index < previous.tray.length; index += 1) {
    const before = previous.tray[index];
    const after = next.tray[index];

    if (
      before?.item !== after?.item ||
      before?.mounted !== after?.mounted ||
      before?.ammo !== after?.ammo
    ) {
      return false;
    }
  }

  return true;
};

/** True when both trays draw the same slots: the same number, and each one's weapon, mounted flag and ammo (T-213). */
const trayDrawn = (previous: MatchHud, next: MatchHud) =>
  previous.tray === next.tray ||
  (previous.tray.length === next.tray.length && traySlotsSame(previous, next));

/**
 * True when neither match changes what the Classic HUD draws from the bus state: the overlays (`PureClassicHud`) and the
 * match HUD's containers (`shell/match-hud/`, T-413). The turn clock and the charge are not compared: they reach the HUD
 * as events (`clock/set`, `power/charge-start`, `power/charge-end`, ADR 0040), never as state.
 */
export const classicSame = (
  previous: MatchHud | null,
  next: MatchHud | null
) => {
  if (previous === null || next === null) {
    return previous === next;
  }

  return (
    previous.teamScores[0] === next.teamScores[0] &&
    previous.teamScores[1] === next.teamScores[1] &&
    botControlled(previous.phase) === botControlled(next.phase) &&
    previous.turnClient === next.turnClient &&
    // The equal-radians test first: `degrees` makes a string, and the aim rarely moves (T-331).
    (previous.pitch === next.pitch ||
      degrees(previous.pitch) === degrees(next.pitch)) &&
    (previous.yaw === next.yaw ||
      degrees(previous.yaw) === degrees(next.yaw)) &&
    previous.windSpeed === next.windSpeed &&
    previous.windDirection[0] === next.windDirection[0] &&
    previous.windDirection[1] === next.windDirection[1] &&
    previous.windDirection[2] === next.windDirection[2] &&
    previous.weapon === next.weapon &&
    // Whether `MountedName` shows (`simMs < weaponNameUntilMs`), inline: a call with `simMs` is a double argument (T-331).
    (previous.weaponNameUntilMs !== undefined &&
      previous.simMs < previous.weaponNameUntilMs) ===
      (next.weaponNameUntilMs !== undefined &&
        next.simMs < next.weaponNameUntilMs) &&
    previous.weaponNameUntilMs === next.weaponNameUntilMs &&
    previous.ammo === next.ammo &&
    trayDrawn(previous, next) &&
    previous.lagging === next.lagging &&
    crosshairSame(previous, next) &&
    printsSame(previous, next) &&
    playerListSame(previous, next)
  );
};

/** Whether two same-length health lists hold the same rows; a loop, since `every` makes a closure per call (T-331). */
const healthSame = (previous: MatchHud, next: MatchHud) => {
  for (let index = 0; index < previous.health.length; index += 1) {
    const before = previous.health[index];
    const after = next.health[index];

    // No `?.` on the doubles: an optional read is a tagged value, which boxes the double (T-331).
    if (before === undefined || after === undefined) {
      return false;
    }

    if (
      before.botId !== after.botId ||
      before.max !== after.max ||
      before.remaining !== after.remaining
    ) {
      return false;
    }
  }

  return true;
};

/**
 * True when the dev panel's rendered structure would show the same text. The clock, power and tick counter are not
 * compared: they write their own text each tick (`live-text.ts`, T-331), so a change of them renders nothing.
 */
export const panelSame = (previous: MatchHud | null, next: MatchHud | null) => {
  if (previous === null || next === null) {
    return previous === next;
  }

  return (
    previous.phase === next.phase &&
    previous.turnNum === next.turnNum &&
    previous.turnClient === next.turnClient &&
    previous.ammo === next.ammo &&
    previous.lastEvent === next.lastEvent &&
    previous.health.length === next.health.length &&
    healthSame(previous, next)
  );
};

/**
 * True when neither the dev panel nor the Classic HUD would draw anything different: the bus state keeps the previous
 * match then, and the per-tick values go to `LiveMatch` instead (T-331). `roundNum` is compared as well; the rest of
 * `MatchHud` is read by one of the two functions above.
 */
export const matchSame = (previous: MatchHud | null, next: MatchHud) =>
  previous !== null &&
  previous.roundNum === next.roundNum &&
  classicSame(previous, next) &&
  panelSame(previous, next);
