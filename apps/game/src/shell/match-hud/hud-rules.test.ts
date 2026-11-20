// spec: docs/specs/ui/hud.md#containers
import { describe, expect, test } from 'bun:test';

import {
  aimAngle,
  aimDirection,
  aimTurn,
  BROADCAST_LINES,
  inventoryItems,
  leaderboardRows,
  pushBroadcast,
  teamBalance
} from './hud-rules.ts';

describe("the containers' rules", () => {
  test('team balance: team 1 over the total, 0.5 with no points (game.cs:1316-1320)', () => {
    expect(teamBalance(0, 0)).toBe(0.5);
    expect(teamBalance(12, 34)).toBeCloseTo(12 / 46, 9);
    expect(teamBalance(5, 0)).toBe(1);
  });

  test('aim: pitch in degrees; direction 180 - wrapped yaw, the original frames read 53.9 and 126.1', () => {
    expect(aimAngle(Math.PI / 4)).toBeCloseTo(45, 9);
    expect(aimDirection(2.2).toFixed(1)).toBe('53.9');
    expect(aimDirection(0.94).toFixed(1)).toBe('126.1');
    expect(aimDirection(2.2 + 2 * Math.PI).toFixed(1)).toBe('53.9');
    expect(aimDirection(0)).toBe(180);
  });

  test('aim turn: the heading change the short way round, across the wrap and whole turns (T-421)', () => {
    expect(aimTurn(1, 1.5)).toBeCloseTo(0.5, 12);
    expect(aimTurn(Math.PI - 0.05, -Math.PI + 0.05)).toBeCloseTo(0.1, 12);
    expect(aimTurn(-Math.PI + 0.05, Math.PI - 0.05)).toBeCloseTo(-0.1, 12);
    expect(aimTurn(0.2, 0.2 + 2 * Math.PI)).toBeCloseTo(0, 12);
  });

  test('leaderboard rows: connected clients in order, admin marked, team 1 flagged', () => {
    const base = {
      connected: true,
      id: 0,
      isAdmin: true,
      kills: 0,
      name: 'Player',
      numPlayers: 2,
      order: 1,
      score: 3,
      team: 2
    };
    expect(
      leaderboardRows([
        base,
        { ...base, id: 1, isAdmin: false, name: 'Ana', order: 0, team: 1 },
        { ...base, connected: false, id: 2, name: 'Gone' }
      ])
    ).toEqual([
      { botz: '2', id: 1, name: 'Ana', points: '3', team: 1 },
      { botz: '2', id: 0, name: '@Player', points: '3', team: 2 }
    ]);
  });

  test('inventory items: the picture key lower-cased, the description as the name', () => {
    expect(
      inventoryItems(
        [{ ammo: 5, item: 'SingleCannon', mounted: true }],
        (item) => (item === 'SingleCannon' ? 'G1 SINGLE CANNON' : undefined)
      )
    ).toEqual([
      {
        ammo: 5,
        item: 'singlecannon',
        label: 'G1 SINGLE CANNON',
        mounted: true
      }
    ]);
  });

  test('broadcast lines keep the last ones', () => {
    let lines: readonly string[] = [];
    for (let index = 0; index < BROADCAST_LINES + 5; index += 1)
      lines = pushBroadcast(lines, String(index));
    expect(lines).toHaveLength(BROADCAST_LINES);
    expect(lines.at(-1)).toBe(String(BROADCAST_LINES + 4));
  });
});
