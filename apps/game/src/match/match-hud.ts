// Projects one tick's report onto what the HUD shows (`MatchHud` in the game bus). Pure: it copies simulation
// values (each bot's health from the snapshot entity, schema v3) and derives nothing (INV-STRUCTURE-005).
import type { MatchHud } from '../shell/game-bus.ts';
import type { TickReport } from './match-driver.ts';

/** The match HUD of a tick report; `previous` supplies the last event when this tick reported none. */
export const toMatchHud = (
  { events, snapshot }: TickReport,
  previous: MatchHud | null
) => {
  // `camera.follow` is the active bot unless a shot is followed (`packages/sim/src/render.rs` `camera`).
  const active = snapshot.entities.find(
    (entity) => entity.kind === 'bot' && entity.id === snapshot.camera.follow
  );

  return {
    ammo: snapshot.hud.ammo,
    clients: snapshot.hud.clients.map(({ id, kills, score, team }) => ({
      id,
      kills,
      score,
      team
    })),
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
    power: snapshot.hud.power,
    roundNum: snapshot.hud.roundNum,
    simMs: snapshot.simMs,
    teamScores: snapshot.hud.teamScores,
    tick: snapshot.tick,
    turnClient: snapshot.hud.turnClient,
    turnNum: snapshot.hud.turnNum,
    weapon:
      active === undefined ? (previous?.weapon ?? null) : active.mountedWeapon,
    windDirection: snapshot.hud.windDirection,
    windSpeed: snapshot.hud.windSpeed,
    yaw: active?.curr.yaw ?? previous?.yaw ?? 0
  } satisfies MatchHud;
};
