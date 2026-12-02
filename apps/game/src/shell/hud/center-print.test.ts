import { describe, expect, test } from 'bun:test';

import {
  END_MS,
  getReadyText,
  lineOrigin,
  nextPrints,
  preciseWidth,
  type PrintInput,
  printRect,
  type Prints,
  printShown,
  roundText,
  TURN_START_MS
} from './center-print.ts';
import { parseFnf } from './fnf-font.ts';

const none = { bottom: null, center: null } satisfies Prints;

/** A scripted 2 x 2 match: two clients (ids 0 and 1), two bots each, round limit 12. */
const tick = (
  simMs: number,
  turnNum: number,
  turnClient: null | number,
  phase: PrintInput['hud']['phase'],
  options: { clients?: number; gameOver?: boolean } = {}
) =>
  ({
    gameOver: options.gameOver ?? false,
    hud: {
      clients: Array.from({ length: options.clients ?? 2 }, (_, id) => ({
        connected: true,
        id,
        isAdmin: id === 0,
        kills: 0,
        name: id === 0 ? 'Ana' : 'Bia',
        numPlayers: 2,
        order: id,
        score: 0,
        team: id + 1
      })),
      phase,
      roundLimit: 12,
      roundNum: 1 + Math.floor((turnNum - 1) / 2),
      simMs,
      turnClient,
      turnNum
    },
    previousTurnNum: 0
  }) satisfies PrintInput;

/** Runs the ticks in order, feeding each its predecessor's turn number as `match-hud.ts` does. */
const run = (inputs: readonly PrintInput[]) => {
  let prints: Prints = none;
  let turnNum = 0;
  const seen: Prints[] = [];

  for (const input of inputs) {
    prints = nextPrints(prints, { ...input, previousTurnNum: turnNum });
    turnNum = input.hud.turnNum;
    seen.push(prints);
  }

  return seen;
};

describe('the turn-start messages (script:base/server/game.cs:220-224)', () => {
  test('say "Get Ready" and the active client, with the round line, for TurnStartDelay', () => {
    const [first] = run([tick(100, 1, 0, 'starting')]);

    expect(first?.center).toEqual({
      lines: 2,
      text: 'Get Ready\n Ana!',
      untilMs: 100 + TURN_START_MS
    });
    expect(first?.bottom).toEqual({
      lines: 1,
      text: 'Row 1 of 12',
      untilMs: 100 + TURN_START_MS
    });
    expect(printShown(first?.center ?? null, 2099)).toBe(true);
    expect(printShown(first?.center ?? null, 2100)).toBe(false);
  });

  test('keep the same object while nothing new is printed', () => {
    const [first, second] = run([
      tick(100, 1, 0, 'starting'),
      tick(116, 1, 0, 'starting')
    ]);

    expect(second).toBe(first);
  });

  test('a turn that starts before the previous message clears replaces it (the pending clear is cancelled)', () => {
    const [first, second] = run([
      tick(100, 1, 0, 'starting'),
      tick(1000, 2, 1, 'starting')
    ]);

    expect(first?.center?.text).toBe('Get Ready\n Ana!');
    expect(second?.center).toEqual({
      lines: 2,
      text: 'Get Ready\n Bia!',
      untilMs: 1000 + TURN_START_MS
    });
    // the first clear (2100) must not hide the second message
    expect(printShown(second?.center ?? null, 2100)).toBe(true);
    expect(printShown(second?.center ?? null, 2999)).toBe(true);
    expect(printShown(second?.center ?? null, 3000)).toBe(false);
  });

  test('the round number is the one nextTurn has after tabClients', () => {
    const seen = run([
      tick(0, 1, 0, 'starting'),
      tick(5000, 2, 1, 'starting'),
      tick(9000, 3, 0, 'starting')
    ]);

    expect(seen.map((prints) => prints.bottom?.text)).toEqual([
      'Row 1 of 12',
      'Row 1 of 12',
      'Row 2 of 12'
    ]);
  });

  test('a turn ended by the verdict prints neither line', () => {
    const [shown] = run([
      tick(0, 1, 0, 'over', { clients: 2, gameOver: true })
    ]);

    expect(shown).toEqual(none);
  });
});

describe('the end of the game (script:base/server/game.cs:1305-1309)', () => {
  test('one client sees the localized game-over notice for EndDelay and it replaces the turn line', () => {
    const [, over] = run([
      tick(0, 1, 0, 'starting', { clients: 1 }),
      tick(500, 1, 0, 'over', { clients: 1, gameOver: true })
    ]);

    expect(over?.center).toEqual({
      lines: 1,
      text: 'Game over',
      untilMs: 500 + END_MS
    });
  });

  test('two clients ask the server for the score instead (no print)', () => {
    const [, over] = run([
      tick(0, 1, 0, 'starting'),
      tick(500, 1, 0, 'over', { gameOver: true })
    ]);

    expect(over?.center?.text).toBe('Get Ready\n Ana!');
  });
});

describe('the dialogs (script:base/client/centerPrint.cs, playGui.gui:59-116)', () => {
  test('texts', () => {
    expect(getReadyText('Ana')).toBe('Get Ready\n Ana!');
    expect(roundText(3, 20)).toBe('Row 3 of 20');
  });

  test('the center dialog sits at height/2 - size, centred; the bottom keeps its top plus the growth', () => {
    expect(printRect('center', 2, { height: 600, width: 800 })).toEqual({
      height: 180,
      left: 125,
      top: 120,
      width: 550
    });
    expect(printRect('center', 1, { height: 768, width: 1024 })).toEqual({
      height: 90,
      left: 237,
      top: 294,
      width: 550
    });
    expect(printRect('bottom', 1, { height: 600, width: 800 })).toEqual({
      height: 90,
      left: 125,
      top: 350,
      width: 550
    });
    expect(printRect('bottom', 1, { height: 768, width: 1024 }).top).toBe(518);
  });
});

describe('the .fnf reader', () => {
  const text =
    'FNF\r\n1\r\nImpact_Bold_Italic_80\r\n3 2 32 65 80\r\n32\t0\t0\t0\t24\t80\t0\t24\r\n65\t1\t157\t162\t45\t80\t1\t33\r\n66\t0\t5\t0\t35\t80\t0\t17\r\n';

  test('reads rows as xOrigin = -s, xIncrement = a - s, and the space without ink', () => {
    const font = parseFnf(text);

    if (font instanceof Error) {
      throw font;
    }
    expect(font.sheetCount).toBe(2);
    expect(font.metrics.height).toBe(80);
    expect(font.metrics.chars[font.metrics.remap[65] ?? -1]).toEqual({
      height: 80,
      sheet: 1,
      width: 45,
      x: 157,
      xIncrement: 32,
      xOrigin: -1,
      y: 162,
      yOrigin: 0
    });
    expect(font.metrics.chars[font.metrics.remap[32] ?? -1]).toMatchObject({
      height: 0,
      width: 0,
      xIncrement: 24
    });
  });

  test('rejects a wrong magic, version and row', () => {
    expect(parseFnf('XXX\r\n1\r\n')).toBeInstanceOf(Error);
    expect(parseFnf('FNF\r\n2\r\n')).toBeInstanceOf(Error);
    expect(
      parseFnf('FNF\r\n1\r\nF\r\n1 1 32 32 80\r\n32\t0\r\n')
    ).toBeInstanceOf(Error);
  });
});

describe('the centring of a line (guiMLTextCtrl.cc:1206-1254, 1330-1334; gFont.cc:250-285)', () => {
  // A face with an overhanging glyph: `y` is 40 wide but advances 25 (the real italic Impact: 15 px over).
  const metrics = {
    baseline: 60,
    chars: [
      {
        height: 80,
        sheet: 0,
        width: 30,
        x: 0,
        xIncrement: 30,
        xOrigin: 0,
        y: 0,
        yOrigin: 0
      },
      {
        height: 80,
        sheet: 0,
        width: 40,
        x: 0,
        xIncrement: 25,
        xOrigin: 0,
        y: 0,
        yOrigin: 0
      }
    ],
    height: 80,
    remap: Array.from({ length: 128 }, (_, code) => (code === 121 ? 1 : 0))
  };

  test('the width adds the last glyph overhang', () => {
    expect(preciseWidth(metrics, 'ab')).toBe(60);
    expect(preciseWidth(metrics, 'ay')).toBe(30 + 25 + 15);
    expect(preciseWidth(metrics, '')).toBe(0);
  });

  test('the origin halves the control width less the precise width, shifted left by half the overhang', () => {
    expect(lineOrigin(metrics, 'ab')).toBe((546 - 60) >> 1);
    expect(lineOrigin(metrics, 'ay')).toBe((546 - 70) >> 1);
  });

  test('a line wider than the control starts at 0', () => {
    expect(lineOrigin(metrics, 'a'.repeat(19))).toBe(0);
  });
});
