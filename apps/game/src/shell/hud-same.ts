// "Did anything this HUD shows change?" for the per-tick match values (T-158). The match changes every simulation tick,
// and a React render of a HUD that shows the same text is garbage the frame loop must not make (AGENTS.md: nothing is
// allocated per frame or tick). The container keeps the previous object while these return true.
import type { MatchHud } from './game-bus.ts';

import { printShown } from './hud/center-print.ts';
import {
  botControlled,
  clockSeconds,
  degrees,
  mountedNameVisible
} from './hud/classic-text.ts';
import { playerListSame } from './hud/player-list.ts';

/** Ticks between refreshes of the dev panel's tick counter (about 4 Hz, like the network panel). */
export const PANEL_TICK_STRIDE = 8;

/** True when both print dialogs hold the same message and show or hide alike (T-168). */
const printsSame = (previous: MatchHud, next: MatchHud) =>
  previous.prints === next.prints &&
  printShown(previous.prints?.center ?? null, previous.simMs) ===
    printShown(next.prints?.center ?? null, next.simMs) &&
  printShown(previous.prints?.bottom ?? null, previous.simMs) ===
    printShown(next.prints?.bottom ?? null, next.simMs);

/** True when both crosshair inputs draw the same (T-176). */
const crosshairSame = (previous: MatchHud, next: MatchHud) =>
  previous.crosshair?.firstPerson === next.crosshair?.firstPerson &&
  previous.crosshair?.mode === next.crosshair?.mode &&
  previous.crosshair?.targetHealth === next.crosshair?.targetHealth;

/** True when both trays draw the same slots: the same number, and each one's weapon, mounted flag and ammo (T-213). */
const trayDrawn = (previous: MatchHud, next: MatchHud) =>
  previous.tray === next.tray ||
  (previous.tray.length === next.tray.length &&
    previous.tray.every(
      (slot, index) =>
        slot.item === next.tray[index]?.item &&
        slot.mounted === next.tray[index].mounted &&
        slot.ammo === next.tray[index].ammo
    ));

/** True when neither match changes what the Classic HUD draws (`PureClassicHud` reads exactly these values). */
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
    clockSeconds(previous.clockRemainingMs) ===
      clockSeconds(next.clockRemainingMs) &&
    botControlled(previous.phase) === botControlled(next.phase) &&
    previous.turnClient === next.turnClient &&
    degrees(previous.pitch) === degrees(next.pitch) &&
    degrees(previous.yaw) === degrees(next.yaw) &&
    previous.power === next.power &&
    previous.windSpeed === next.windSpeed &&
    previous.windDirection[0] === next.windDirection[0] &&
    previous.windDirection[1] === next.windDirection[1] &&
    previous.windDirection[2] === next.windDirection[2] &&
    previous.weapon === next.weapon &&
    mountedNameVisible(previous.simMs, previous.weaponNameUntilMs) ===
      mountedNameVisible(next.simMs, next.weaponNameUntilMs) &&
    previous.weaponNameUntilMs === next.weaponNameUntilMs &&
    previous.ammo === next.ammo &&
    trayDrawn(previous, next) &&
    previous.lagging === next.lagging &&
    crosshairSame(previous, next) &&
    printsSame(previous, next) &&
    playerListSame(previous, next)
  );
};

/** True when the dev panel would show the same text; the tick counter alone refreshes every few ticks. */
export const panelSame = (previous: MatchHud | null, next: MatchHud | null) => {
  if (previous === null || next === null) {
    return previous === next;
  }

  return (
    previous.phase === next.phase &&
    previous.turnNum === next.turnNum &&
    previous.turnClient === next.turnClient &&
    (previous.clockRemainingMs === null
      ? next.clockRemainingMs === null
      : next.clockRemainingMs !== null &&
        (previous.clockRemainingMs / 1000).toFixed(1) ===
          (next.clockRemainingMs / 1000).toFixed(1)) &&
    previous.ammo === next.ammo &&
    previous.power.toFixed(2) === next.power.toFixed(2) &&
    previous.lastEvent === next.lastEvent &&
    previous.health.length === next.health.length &&
    previous.health.every(
      (bot, index) =>
        bot.botId === next.health[index]?.botId &&
        bot.max === next.health[index].max &&
        bot.remaining === next.health[index].remaining
    ) &&
    Math.abs(next.tick - previous.tick) < PANEL_TICK_STRIDE
  );
};
