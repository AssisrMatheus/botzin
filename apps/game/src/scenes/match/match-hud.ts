// Projects one tick's report onto what the HUD shows (`MatchHud` in the game bus). Pure: it copies simulation
// values (each bot's health from the snapshot entity, schema v3) and derives nothing (INV-STRUCTURE-005).
import type { EntityView, TurnPhase } from '@botzin/snapshot/types';

import type { MatchHud } from '../../shell/game-bus.ts';
import type { TickReport } from './sim/tick-driver.ts';

import { nextPrints } from '../../shell/hud/center-print.ts';
import { botControlled } from '../../shell/hud/classic-text.ts';
import { clientsSame } from '../../shell/hud/player-list.ts';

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
  simMs: number,
  phase: TurnPhase = 'active'
) =>
  mountedNameStarts(weapon, ammo, previous, phase)
    ? simMs + MOUNTED_NAME_MS
    : previous?.weaponNameUntilMs;

/**
 * Whether this tick starts the `MountedName` timer (the condition of {@link mountedNameUntil}), with no double in or out:
 * the match feed calls it each tick and adds the time itself only when it is true (T-331).
 */
const mountedNameStarts = (
  weapon: null | string,
  ammo: null | number,
  previous: MatchHud | null,
  phase: TurnPhase
) =>
  // From the shot until the next turn the control object is the camera (`botControlled`), so `Player::onInventory`
  // sends no `setInv` (it checks `getControlObject() == %this`, `player.cs:1501-1504`); the next turn's `setInv` is
  // the first inventory event after, whether or not the tray changed.
  botControlled(phase) &&
  weapon !== null &&
  (weapon !== previous?.weapon ||
    ammo !== previous.ammo ||
    !botControlled(previous.phase));

/** `PlayGui::setTurnClock(0)` sets `TurnClock.setTime(0 + 1000)` (`script:base/client/playGui.cs:38-42`). */
const RELEASE_CLOCK_MS = 1000;

/**
 * The clock the HUD prints. The sim's clock is `null` once the turn is not active, but the original does not stop its
 * clock at the shot: `onStartFire` -> `processStageEnd` -> `cancelClock` sends `SetTurnClock 0`
 * (`script:base/server/game.cs:340-352, 376-382`), `clientCmdSetTurnClock(0)` (`client/game.cs:6-12`) restarts the
 * reverse clock at 1000 ms and `GuiClockHud` counts that down and clamps at 0 (`botzin.patch.exe` `FUN_004e3840`,
 * `FUN_004e3980`; `docs/research/play-gui.md`). So it reads `01` for up to one second after the shot, then `00`, until
 * the next `clientCmdStartTurn` sets the turn time again.
 */
export const clockAfterShot = (
  clockRemainingMs: null | number,
  previous: MatchHud | null,
  simMs: number
): null | number => {
  if (clockRemainingMs !== null || previous === null) {
    return clockRemainingMs;
  }

  if (previous.clockRemainingMs === null) {
    return null;
  }

  return previous.phase === 'active'
    ? RELEASE_CLOCK_MS
    : Math.max(0, previous.clockRemainingMs - (simMs - previous.simMs));
};

/** No message on either dialog (`missionLoad.cs:23-24` clears both at a mission load). */
const NO_PRINTS = { bottom: null, center: null } as const;

/** Whether a tick's events include the end of the game. */
const hasGameOver = (events: TickReport['events']) => {
  for (const { event } of events) {
    if (event.kind === 'gameOver') {
      return true;
    }
  }

  return false;
};

/** The score lines: the previous tick's array while they draw the same, else a copy (the snapshot's are reused buffers). */
const clientLines = (
  lines: MatchHud['clients'],
  previous: MatchHud | null
): MatchHud['clients'] =>
  previous !== null && clientsSame(previous.clients, lines)
    ? previous.clients
    : lines.map((client) => ({ ...client }));

/** The health rows of the bots: the previous tick's array while no bot's id, maximum or health moved, else new rows. */
const healthRows = (
  entities: TickReport['snapshot']['entities'],
  previous: MatchHud | null
): MatchHud['health'] => {
  const before = previous?.health;
  let count = 0;
  let same = before !== undefined;

  // Indexed loops: a `for of` makes an iterator object per call in the lower tiers (T-331).
  for (let at = 0, size = entities.length; at < size; at += 1) {
    const entity = entities[at];

    if (entity?.kind !== 'bot') {
      continue;
    }

    const row = before?.[count];

    same &&=
      row?.botId === entity.id &&
      row.max === entity.maxHealth &&
      row.remaining === entity.health;
    count += 1;
  }

  if (same && before?.length === count) {
    return before;
  }

  const rows: MatchHud['health'][number][] = [];

  for (let at = 0, size = entities.length; at < size; at += 1) {
    const entity = entities[at];

    if (entity?.kind === 'bot') {
      rows.push({
        botId: entity.id,
        max: entity.maxHealth,
        remaining: entity.health
      });
    }
  }

  return rows;
};

/**
 * A scratch `MatchHud` with every field present from the start. Its number fields begin as numbers, so V8 keeps them
 * double fields written in place: a field that first held `undefined` or `null` is tagged for good and boxes every
 * double stored into it (`docs/research/hud-allocation.md`, T-331). The fields that can be `null` or absent are
 * tagged by nature; they hold what the snapshot gives (a small integer or an existing object), not a new double.
 */
export const emptyMatchHud = (): MutableMatchHud => ({
  ammo: null,
  clients: [],
  clockRemainingMs: null,
  crosshair: undefined,
  health: [],
  lagging: undefined,
  lastEvent: null,
  phase: 'pending',
  playerList: true,
  power: 0,
  prints: undefined,
  roundNum: 0,
  simMs: 0,
  teamScores: [0, 0],
  tick: 0,
  tray: [],
  turnClient: null,
  turnNum: 0,
  weapon: null,
  weaponNameUntilMs: undefined,
  windDirection: [0, 0, 0],
  windSpeed: 0
});

/** The crosshair and lag feed `createHudWiring().onTick` returns. */
export type HudFeed = Pick<MatchHud, 'crosshair' | 'lagging'>;

/** A `MatchHud` whose fields can be rewritten: the match feed's scratch. */
export type MutableMatchHud = {
  -readonly [Key in keyof MatchHud]: MatchHud[Key];
};

/**
 * The active bot's aim of the latest tick (`GuiAngleHud` axes 0 and 2, T-141), which the match feed writes in place and
 * the HUD events read (T-421). A class, not a `{ pitch, yaw }` literal: a literal shares its hidden class with every
 * literal of the same keys any loaded code makes, and one that stores a non-number there tags the fields, after which
 * each double written is a new heap number (T-415). Held while no bot is followed (a shot in flight).
 */
export class AimTick {
  /** The active bot's id; -1 before the first. */
  botId = -1;
  /** The pitch in radians, up-positive. */
  pitch = 0;
  /** The heading in radians, counter-clockwise. */
  yaw = 0;
}

/**
 * Writes the match HUD of a tick report into `target` (and returns it): the same values as {@link toMatchHud}, with no
 * object made per tick (T-331). `previous` is the last match the bus committed, which holds what changed (the per-tick
 * values live in `LiveMatch`), so it supplies the last event and weapon when this tick has none. `feed`, when given,
 * supplies `crosshair` and `lagging`. `aim`, when given, gets the active bot's aim; it keeps the last one while no bot
 * is followed (T-421).
 */
export const fillMatchHud = (
  target: MutableMatchHud,
  { events, snapshot }: TickReport,
  previous: MatchHud | null,
  playerList = true,
  feed?: HudFeed,
  aim?: AimTick
) => {
  // `camera.follow` is the active bot unless a shot is followed (`packages/sim/src/render.rs` `camera`).
  let active: EntityView | undefined;

  // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per tick (T-331)
  for (let index = 0; index < snapshot.entities.length; index += 1) {
    const entity = snapshot.entities[index];

    if (entity?.kind === 'bot' && entity.id === snapshot.camera.follow) {
      active = entity;
      break;
    }
  }

  const weapon =
    active === undefined ? (previous?.weapon ?? null) : active.mountedWeapon;
  const last = events.length === 0 ? undefined : events.at(-1)?.event.kind;

  target.ammo = snapshot.hud.ammo;
  target.clients = clientLines(snapshot.hud.clients, previous);
  // `clockAfterShot` only when the sim's clock is null: a call with `simMs` is a double argument per tick (T-331).
  target.clockRemainingMs =
    snapshot.hud.clockRemainingMs !== null || previous === null
      ? snapshot.hud.clockRemainingMs
      : clockAfterShot(null, previous, snapshot.simMs);
  target.health = healthRows(snapshot.entities, previous);
  target.lastEvent = last ?? previous?.lastEvent ?? null;
  target.phase = snapshot.hud.phase;
  // Branches, not `?.`: a chain of `?.` and `??` makes a tagged value, which boxes the double it holds (T-331).
  if (aim !== undefined && active !== undefined) {
    aim.botId = active.id;
    aim.pitch = active.curr.pitch;
    aim.yaw = active.curr.yaw;
  }

  target.playerList = playerList;
  target.power = snapshot.hud.power;
  target.prints = printsOf(snapshot, events, previous);
  target.roundNum = snapshot.hud.roundNum;
  target.simMs = snapshot.simMs;
  target.teamScores = snapshot.hud.teamScores;
  target.tick = snapshot.tick;
  target.tray = snapshot.hud.tray;
  target.turnClient = snapshot.hud.turnClient;
  target.turnNum = snapshot.hud.turnNum;
  target.weapon = weapon;
  target.weaponNameUntilMs = mountedNameStarts(
    weapon,
    snapshot.hud.ammo,
    previous,
    snapshot.hud.phase
  )
    ? snapshot.simMs + MOUNTED_NAME_MS
    : previous?.weaponNameUntilMs;
  target.windDirection = snapshot.hud.windDirection;
  target.windSpeed = snapshot.hud.windSpeed;

  if (feed !== undefined) {
    target.crosshair = feed.crosshair;
    target.lagging = feed.lagging;
  }

  return target;
};

/** The print dialogs after a tick: `nextPrints`, which returns the previous ones unless a turn started or the game ended. */
const printsOf = (
  snapshot: TickReport['snapshot'],
  events: TickReport['events'],
  previous: MatchHud | null
) => {
  const before = previous?.prints ?? NO_PRINTS;
  const gameOver = events.length > 0 && hasGameOver(events);

  // `nextPrints` changes nothing without a new turn number or the game-over event.
  if (snapshot.hud.turnNum === (previous?.turnNum ?? 0) && !gameOver) {
    return before;
  }

  return nextPrints(before, {
    gameOver,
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
  });
};

/** The match HUD of a tick report as a new object; see {@link fillMatchHud}, which makes none. */
export const toMatchHud = (
  report: TickReport,
  previous: MatchHud | null,
  playerList = true
) => {
  const target = {} as MutableMatchHud;

  return fillMatchHud(target, report, previous, playerList) satisfies MatchHud;
};
