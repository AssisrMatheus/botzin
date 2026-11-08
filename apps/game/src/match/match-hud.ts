// Projects one tick's report onto what the HUD shows (`MatchHud` in the game bus). Pure: it copies simulation
// values (each bot's health from the snapshot entity, schema v3) and derives nothing (INV-STRUCTURE-005).
import type { MatchHud } from '../shell/game-bus.ts';
import type { TickReport } from './match-driver.ts';

import { nextPrints } from '../shell/hud/center-print.ts';

/** `MountedName.schedule("2000", "SetVisible", "0")` (`script:base/client/playGui.cs:92`). */
const MOUNTED_NAME_MS = 2000;

/**
 * When `MountedName` hides: the server sends `setInv` on every inventory change of the controlled player
 * (`script:base/server/player.cs:1497-1505`, `Player::onInventory`, which an ammo change triggers too), the client
 * rebuilds the tray (`script:base/client/inventory.cs:7-40`) and `PlayGui::updateInv` shows the name for 2000 ms when a
 * tray is mounted (`playGui.cs:87-92`). The port treats a change of the mounted weapon or its ammo as that event, and
 * the first tick as the initial `setInv`.
 */
export const mountedNameUntil = (
  weapon: null | string,
  ammo: null | number,
  previous: MatchHud | null,
  simMs: number
) =>
  weapon !== null && (weapon !== previous?.weapon || ammo !== previous.ammo)
    ? simMs + MOUNTED_NAME_MS
    : previous?.weaponNameUntilMs;

/** No message on either dialog (`missionLoad.cs:23-24` clears both at a mission load). */
const NO_PRINTS = { bottom: null, center: null } as const;

/** The match HUD of a tick report; `previous` supplies the last event when this tick reported none. */
export const toMatchHud = (
  { events, snapshot }: TickReport,
  previous: MatchHud | null,
  playerList = true
) => {
  // `camera.follow` is the active bot unless a shot is followed (`packages/sim/src/render.rs` `camera`).
  const active = snapshot.entities.find(
    (entity) => entity.kind === 'bot' && entity.id === snapshot.camera.follow
  );

  const weapon =
    active === undefined ? (previous?.weapon ?? null) : active.mountedWeapon;

  return {
    ammo: snapshot.hud.ammo,
    clients: snapshot.hud.clients.map((client) => ({ ...client })),
    clockRemainingMs: snapshot.hud.clockRemainingMs,
    health: snapshot.entities
      .filter((entity) => entity.kind === 'bot')
      .map((bot) => ({
        botId: bot.id,
        max: bot.maxHealth,
        remaining: bot.health
      })),
    lastEvent: events.at(-1)?.event.kind ?? previous?.lastEvent ?? null,
    phase: snapshot.hud.phase,
    pitch: active?.curr.pitch ?? previous?.pitch ?? 0,
    playerList,
    power: snapshot.hud.power,
    prints: nextPrints(previous?.prints ?? NO_PRINTS, {
      gameOver: events.some(({ event }) => event.kind === 'gameOver'),
      hud: {
        clients: snapshot.hud.clients,
        phase: snapshot.hud.phase,
        roundLimit: snapshot.hud.roundLimit,
        roundNum: snapshot.hud.roundNum,
        simMs: snapshot.simMs,
        turnClient: snapshot.hud.turnClient,
        turnNum: snapshot.hud.turnNum
      },
      previousTurnNum: previous?.turnNum ?? 0
    }),
    roundNum: snapshot.hud.roundNum,
    simMs: snapshot.simMs,
    teamScores: snapshot.hud.teamScores,
    tick: snapshot.tick,
    turnClient: snapshot.hud.turnClient,
    turnNum: snapshot.hud.turnNum,
    weapon,
    weaponNameUntilMs: mountedNameUntil(
      weapon,
      snapshot.hud.ammo,
      previous,
      snapshot.simMs
    ),
    windDirection: snapshot.hud.windDirection,
    windSpeed: snapshot.hud.windSpeed,
    yaw: active?.curr.yaw ?? previous?.yaw ?? 0
  } satisfies MatchHud;
};
