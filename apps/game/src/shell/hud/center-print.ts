import type { MatchHud } from '../game-bus.ts';
import type { Rect } from './classic-layout.ts';
// The on-screen turn messages: `centerPrintAll` and `bottomPrintAll` of the server and `clientCmdCenterPrint` /
// `clientCmdBottomPrint` of the client (T-168). Every number, text and rule is a script line; `script:` paths are
// under `work/scripts/decompiled/`. Pure: the sim's snapshot and events in, what the two dialogs show out
// (`docs/research/play-gui.md`, "Center and bottom print").
import type { GuiFontMetrics } from './gui-font-metrics.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { glyphLayout, glyphOf } from './gui-font-metrics.ts';

/** One message on screen: the text (`\n` breaks a line), the sim time it clears at, and its `%size`. */
export type Print = {
  /** `%size`: 1, 2 or 3, the dialog's height is `CENTER_PRINT_SIZES[lines]`. */
  readonly lines: 1 | 2 | 3;
  readonly text: string;
  /** `schedule(%time * 1000, 0, "clientCmdClear...")`: the sim ms the dialog hides at. */
  readonly untilMs: number;
};

/** What the two dialogs hold; a `null` dialog is hidden. */
export type Prints = {
  readonly bottom: null | Print;
  readonly center: null | Print;
};

/** `$CenterPrintSizes` (`script:base/client/centerPrint.cs:3-5`): the dialog height in pixels by `%size`. */
export const CENTER_PRINT_SIZES = { 1: 90, 2: 180, 3: 270 } as const;

/** `$Game::TurnStartDelay = 2.0 * 1000.0` (`script:base/server/game.cs:2`): how long the turn-start messages stay. */
export const TURN_START_MS = 2000;

/** `$Game::EndDelay = 10.0 * 1000.0` (`script:base/server/game.cs:5`). */
export const END_MS = 10_000;

// spec: docs/specs/game/i18n.md#messages
// The printed wording is the `@botzin/i18n` message of the original's key, read when a line is made so it follows the
// page's locale: `MsgGameGetReadyMsg=Get Ready\n` (`lang/en-us.lng:251`; `\n` read as a line break, `HYPOTHESIS`),
// `MsgGameRoundMsg=Row` and `MsgGameRoundOfMsg= of` (`lang/en-us.lng:249-250`), and `literal_game_over`, the literal
// `Fim de jogo` of `script:base/server/game.cs:1309`.

/** The dialog's authored width (`script:base/client/ui/playGui.gui:66`, `:94`). */
const WIDTH = 550;

/** The bottom dialog's authored top in the 800x600 root (`playGui.gui:93`, `vertSizing = "top"`). */
const BOTTOM_TOP = 350;

/** The authored root height; `vertSizing = "top"` moves the bottom dialog by the growth past it (`guiControl.cc`). */
const ROOT_HEIGHT = 600;

/** The text control's width (`playGui.gui:78`), the centring width of every line. */
export const PRINT_TEXT_WIDTH = 546;

/**
 * `GFont::getStrNWidthPrecise`: the sum of the glyph advances plus the last glyph's overhang, `width - xIncrement` when
 * the bitmap is wider than its advance (stock `vendor/tge14/.../engine/dgl/gFont.cc:250-285`; `HYPOTHESIS` that
 * Botzin's `.fnf` font class keeps it, which the measured 6 to 7 px of T-168 confirm, `docs/research/play-gui.md`).
 * `GuiMLTextCtrl::splitAtomListEmit` sets every atom's width, and so the line's `totalWidth`, with it
 * (`guiMLTextCtrl.cc:1206-1254`). The italic Impact face overhangs 15 px on a `y` and 13 px on a `6`.
 */
export const preciseWidth = (metrics: GuiFontMetrics, line: string) => {
  const { width } = glyphLayout(metrics, line);
  const last = glyphOf(metrics, line.codePointAt(line.length - 1) ?? 0);

  return last !== undefined && line !== '' && last.width > last.xIncrement
    ? width + last.width - last.xIncrement
    : width;
};

/**
 * Where a centred line's first pen position sits in the text control: `mCurX += (width - totalWidth) >> 1` when the
 * line fits (`guiMLTextCtrl.cc:1330-1334`), with
 * `totalWidth` the {@link preciseWidth}.
 */
export const lineOrigin = (metrics: GuiFontMetrics, line: string) => {
  const total = preciseWidth(metrics, line);

  return total < PRINT_TEXT_WIDTH ? (PRINT_TEXT_WIDTH - total) >> 1 : 0;
};

/** Whether a dialog shows at sim time `simMs`. */
export const printShown = (print: null | Print, simMs: number) =>
  print !== null && simMs < print.untilMs;

/**
 * `clientCmdCenterPrint` places the dialog at `getRes().y / 2 - size`, centred horizontally (`centerPrint.cs:28`,
 * horizSizing `center`: `(parent - extent) >> 1`); `clientCmdBottomPrint` leaves `position` and resizes only the extent,
 * so the dialog keeps its authored top, moved down with the parent (`vertSizing = "top"`). Rectangles are in the
 * box's own pixels (the original's resolution), relative to the box.
 */
export const printRect = (
  kind: 'bottom' | 'center',
  lines: 1 | 2 | 3,
  box: { readonly height: number; readonly width: number }
) => {
  const height = CENTER_PRINT_SIZES[lines];

  return {
    height,
    left: (box.width - WIDTH) >> 1,
    top:
      kind === 'center'
        ? Math.trunc(box.height / 2 - height)
        : BOTTOM_TOP + box.height - ROOT_HEIGHT,
    width: WIDTH
  } satisfies Rect;
};

/** The text of the turn-start round line: `bottomPrintAll(Row SPC RoundNum of limit)` (`game.cs:220`). */
export const roundText = (roundNum: number, roundLimit: number) =>
  `${m.MsgGameRoundMsg()} ${String(roundNum)}${m.MsgGameRoundOfMsg()} ${String(roundLimit)}`;

/** The text of the get-ready line (`game.cs:224`): `$Str::MsgGameGetReadyMsg SPC name @ "!"`. */
export const getReadyText = (name: string) =>
  `${m.MsgGameGetReadyMsg()} ${name}!`;

/** The inputs of one tick, all copied from the sim's snapshot and events. */
export type PrintInput = {
  /** A `gameOver` event arrived this tick. */
  readonly gameOver: boolean;
  readonly hud: Pick<
    MatchHud,
    'clients' | 'roundNum' | 'simMs' | 'turnClient' | 'turnNum'
  > & { readonly phase: MatchHud['phase']; readonly roundLimit: number };
  /** The previous tick's turn number, 0 before the first. */
  readonly previousTurnNum: number;
};

/**
 * The two dialogs after one tick. `nextTurn` (`game.cs:199-234`) prints the round line (DeathMatch, always) and the
 * get-ready line for `TurnStartDelay`, unless `checkGameState` ended the match first (`:206-209` returns before them);
 * `checkGameState` prints "Fim de jogo" for `EndDelay` when the match began with one client (`:1305-1309`; with more it
 * asks the server for the score instead, `MASERequestScore`, which the port does not have). A new message replaces the
 * old one and cancels its pending clear (`centerPrint.cs:18-33`), so the latest wins. Returns `previous` itself when
 * nothing changed.
 */
export const nextPrints = (previous: Prints, input: PrintInput) => {
  const { hud } = input;
  const turnStarted =
    hud.turnNum !== input.previousTurnNum &&
    hud.phase !== 'over' &&
    hud.turnClient !== null;
  let { bottom, center } = previous;

  if (turnStarted) {
    const name =
      hud.clients.find((client) => client.id === hud.turnClient)?.name ?? '';

    bottom = {
      lines: 1,
      text: roundText(hud.roundNum, hud.roundLimit),
      untilMs: hud.simMs + TURN_START_MS
    };
    center = {
      lines: 2,
      text: getReadyText(name),
      untilMs: hud.simMs + TURN_START_MS
    };
  }
  if (
    input.gameOver &&
    hud.clients.filter(({ order }) => order >= 0).length <= 1
  ) {
    center = {
      lines: 1,
      text: m.literal_game_over(),
      untilMs: hud.simMs + END_MS
    };
  }

  return bottom === previous.bottom && center === previous.center
    ? previous
    : ({ bottom, center } satisfies Prints);
};
