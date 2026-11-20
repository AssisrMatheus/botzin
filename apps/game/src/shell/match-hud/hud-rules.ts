import type { TrayView } from '@botzin/snapshot/types';
import type { LeaderboardRow } from '@botzin/ui/hud/game-leaderboard';
// spec: docs/specs/ui/hud.md#containers
// The rules the match HUD's containers apply to the bus's values before handing them to the pure elements. Pure, so a
// Bun test states the numbers; every rule is the original's, cited. Nothing here is a sim rule: the sim's values are
// copied and laid out as the original's client scripts lay them out.
import type { InventoryItem } from '@botzin/ui/hud/inventory';

import type { MatchHud } from '../game-bus.ts';

import { playerListRows } from '../hud/player-list.ts';

/**
 * Team 1's share of the points, the balance gauge's value: `eq = team1 / total`, 0.5 while nobody has a point
 * (`script:base/server/game.cs:1316-1320`, DeathMatch, sent by `clientCmdSetGameScore`).
 * @param team1 team 1's total
 * @param team2 team 2's total
 * @returns the share, 0 to 1
 */
export const teamBalance = (team1: number, team2: number): number => {
  const total = team1 + team2;

  return total <= 0 ? 0.5 : team1 / total;
};

/**
 * The angle box's value: the pitch in degrees (`GuiAngleHud` axis 0, `HYPOTHESIS` on the unit, as `classic-text.ts`
 * `degrees`).
 * @param pitch the pitch in radians
 * @returns degrees
 */
export const aimAngle = (pitch: number): number => (pitch * 180) / Math.PI;

/**
 * The direction box's value: `180 - degrees(yaw wrapped to (-pi, pi])`, in [0, 360) (`GuiAngleHud` axis 2,
 * `bin:0x4e2ea0`, T-296; `classic-text.ts` `directionDegrees` has the evidence).
 * @param yaw the yaw in radians
 * @returns degrees
 */
export const aimDirection = (yaw: number): number =>
  180 - (Math.atan2(Math.sin(yaw), Math.cos(yaw)) * 180) / Math.PI;

/**
 * The heading change from `from` to `to` the short way round, in (-pi, pi]: a tween between two headings turns this
 * way, so the direction box never sweeps the long way across its wrap (T-421).
 * @param from the heading shown, radians
 * @param to the new heading, radians
 * @returns the signed change, radians
 */
export const aimTurn = (from: number, to: number): number => {
  const change = to - from;

  return Math.atan2(Math.sin(change), Math.cos(change));
};

/**
 * The leaderboard's rows from the snapshot's client lines (`PlayerListGui::update`, `playerList.gui:105-117`, through
 * `player-list.ts` `playerListRows`): team 1's rows in its colour.
 * @param clients the client lines
 * @returns the rows
 */
export const leaderboardRows = (
  clients: MatchHud['clients']
): readonly LeaderboardRow[] =>
  playerListRows(clients).map((row) => ({
    botz: row.bots,
    id: row.id,
    name: row.name,
    points: row.points,
    team: row.red ? 1 : 2
  }));

/**
 * The tray's items: one per tray in slot order (`PlayGui::updateInv`, `script:base/client/playGui.cs:53-96`), the
 * picture keyed by the lower-cased class name (`strlwr(className)`, `:63-65`), named by the item's description.
 * @param tray the sim's tray (`HudView.tray`)
 * @param describe the item's localized description
 * @returns the items
 */
export const inventoryItems = (
  tray: readonly TrayView[],
  describe: (item: string) => string | undefined
): readonly InventoryItem[] =>
  tray.map((entry) => ({
    ammo: entry.ammo,
    item: entry.item.toLowerCase(),
    label: describe(entry.item),
    mounted: entry.mounted
  }));

/** The broadcast lines kept: `HYPOTHESIS`, the log's own bound (`$pref::HudMessageLogSize`, `defaults.cs:19`). */
export const BROADCAST_LINES = 40;

/**
 * Adds a broadcast line, keeping the last {@link BROADCAST_LINES}.
 * @param lines the lines so far
 * @param text the new line
 * @returns the lines
 */
export const pushBroadcast = (
  lines: readonly string[],
  text: string
): readonly string[] => [
  ...lines.slice(Math.max(0, lines.length - BROADCAST_LINES + 1)),
  text
];
