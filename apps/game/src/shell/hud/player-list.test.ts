// T-161 oracle item 3: the player list's rows for a 2 players x 2 bots match (`?bots=2`), through a kill, a score, a
// restart and F2. Each expectation cites the script line it ports.
import { describe, expect, test } from 'bun:test';

import type { PlayerListClient } from './player-list.ts';

import { createControls } from '../../match/controls.ts';
import {
  borderPieces,
  playerListRows,
  playerListSame,
  stripMlControlChars
} from './player-list.ts';

/** A client line as the snapshot carries it. */
const client = (overrides: Partial<PlayerListClient>) =>
  ({
    connected: true,
    id: 0,
    isAdmin: false,
    kills: 0,
    name: 'Player',
    numPlayers: 2,
    order: 0,
    score: 0,
    team: 1,
    ...overrides
  }) satisfies PlayerListClient;

/** The two clients of the milestone match: two bots each (`game.cs:537`), the host first (`clientConnection.cs:159`). */
const start = (): [PlayerListClient, PlayerListClient] => [
  client({ id: 0, isAdmin: true, name: 'Player', order: 0, team: 1 }),
  client({ id: 1, name: 'Player.1', order: 1, team: 2 })
];

/** The row texts as `PlayerListGuiList` holds them, minus the colour code. */
const texts = (clients: readonly PlayerListClient[]) =>
  playerListRows(clients).map((row) => [row.name, row.points, row.bots]);

describe('player list rows', () => {
  test('a 2x2 match start: the host is `@`, scores 0, two bots each, in order', () => {
    // `playerList.gui:105` `%tag @ nameBase TAB score TAB numPlayers TAB order`; `isAdmin` `clientConnection.cs:159`.
    expect(texts(start())).toEqual([
      ['@Player', '0', '2'],
      ['Player.1', '0', '2']
    ]);
  });

  test('team 1 rows are red, team 2 rows white (`\\x02` is fontColors[1], `playerList.gui:107`)', () => {
    expect(playerListRows(start()).map((row) => row.red)).toEqual([
      true,
      false
    ]);
  });

  test('after a kill: the killer scores, the victim client has one bot left (`incScore` `clientConnection.cs:351`, `removePlayer` `game.cs:768`)', () => {
    const [host, guest] = start();

    expect(
      texts([
        { ...host, score: 1 },
        { ...guest, numPlayers: 1 }
      ])
    ).toEqual([
      ['@Player', '1', '2'],
      ['Player.1', '0', '1']
    ]);
  });

  test('rows sort ascending on `order`, not on arrival (`sortNumerical("3", "1")`, `playerList.gui:116`)', () => {
    const [host, guest] = start();

    expect(
      texts([
        { ...host, order: 1 },
        { ...guest, order: 0 }
      ]).map((row) => row[0])
    ).toEqual(['Player.1', '@Player']);
  });

  test('a restart zeroes the scores and refills the bots (`startGame` `game.cs:528`, `setClientDefaults` `gamelobby.cs:55-57`)', () => {
    const [host, guest] = start();
    const played = [
      { ...host, kills: 2, score: 2 },
      { ...guest, numPlayers: 0, score: -1 }
    ];
    const restarted = start();

    expect(texts(played)).toEqual([
      ['@Player', '2', '2'],
      ['Player.1', '-1', '0']
    ]);
    expect(texts(restarted)).toEqual(texts(start()));
    expect(texts(restarted)[0]).toEqual(['@Player', '0', '2']);
  });

  test('a client that left has no row (`clientCmdClientRemove` `clientList.cs:114`)', () => {
    const [host, guest] = start();

    expect(texts([host, { ...guest, connected: false }])).toEqual([
      ['@Player', '0', '2']
    ]);
  });

  test('markup control characters are stripped from names (`StripMLControlChars`, `HYPOTHESIS` on the set)', () => {
    expect(stripMlControlChars('a\u0002b\tc\nd')).toBe('abcd');
  });
});

describe('player list change detection', () => {
  /** The two fields `playerListSame` reads. */
  const hud = (clients: readonly PlayerListClient[], playerList = true) => ({
    clients,
    playerList
  });

  test('equal lines are the same, any shown field or the toggle makes a difference', () => {
    const base = start();

    expect(playerListSame(hud(base), hud(start()))).toBe(true);
    expect(
      playerListSame(hud(base), hud([{ ...base[0], score: 1 }, base[1]]))
    ).toBe(false);
    expect(
      playerListSame(hud(base), hud([base[0], { ...base[1], numPlayers: 1 }]))
    ).toBe(false);
    expect(playerListSame(hud(base), hud(base, false))).toBe(false);
  });
});

describe('F2', () => {
  test('the list starts open and F2 toggles it on the press (`playGui.cs:31`, `togglePlayerList` `default.bind.cs:42-46`)', () => {
    const controls = createControls();

    expect(controls.view().playerList).toBe(true);
    controls.key('F2', true);
    controls.key('F2', false);
    expect(controls.view().playerList).toBe(false);
    controls.key('F2', true);
    expect(controls.view().playerList).toBe(true);
  });
});

describe('border pieces', () => {
  test('a 160x190 control: corners 1:1, edges stretched between them (`GuiBitmapBorderCtrl::onRender`)', () => {
    const pieces = borderPieces(160, 190);

    expect(pieces[0].destination).toEqual({
      height: 1,
      left: 0,
      top: 0,
      width: 9
    });
    expect(pieces[1].destination).toEqual({
      height: 1,
      left: 158,
      top: 0,
      width: 2
    });
    // The top edge runs between the corners; its source loses one pixel at each end.
    expect(pieces[2].destination).toEqual({
      height: 1,
      left: 9,
      top: 0,
      width: 149
    });
    expect(pieces[2].source).toEqual({
      height: 1,
      left: 14,
      top: 1,
      width: 7
    });
    // The bottom row is 8 high at the bottom of the control.
    expect(pieces[6].destination).toEqual({
      height: 8,
      left: 4,
      top: 182,
      width: 148
    });
    expect(pieces[7].destination).toEqual({
      height: 8,
      left: 152,
      top: 182,
      width: 8
    });
  });
});
