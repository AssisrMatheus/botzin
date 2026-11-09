// The in-match chat (T-176): the chat window, its message log and the message line, as `script:base/client/chatHud.cs`,
// `messageHud.cs`, `ui/chatHud.gui` and the server's `message.cs` define them. Pure, so a Bun test states the numbers.
// `script:` paths are under `work/scripts/decompiled/`; `lang:` is `work/t-005/game/lang/en-us.lng`.
import type { Rect } from './classic-layout.ts';

/** A rectangle from the `.gui` extents. */
const rect = (left: number, top: number, width: number, height: number) =>
  ({ height, left, top, width }) satisfies Rect;

/** The controls of `script:base/client/ui/chatHud.gui` (800x600 root, `MainChatHud` `:58`, `MessageHud` `:1`). */
export const CHAT_RECTS = {
  /** `GuiBitmapCtrl` with `hudfill.png` inside it, `:75-83`: `position "1 1"`, `extent "433 78"`. */
  fill: rect(1, 1, 433, 78),
  /** `GuiControl(MessageHud_Frame)` `chatHud.gui:12-17`, and `MessageHud::open` `windowPos`/`windowExt` (`messageHud.cs:27-28`). */
  frame: rect(103, 529, 694, 17),
  /** `GuiTextCtrl(MessageHud_Text)` `:18-25`: `position "14 0"`. */
  label: rect(14, 0, 0, 0),
  /** `GuiMessageVectorCtrl(ChatHud)` `:119-136`: `position "1 1"`, `extent "435 16"` in `ChatScrollHud` (435x80, `:101-111`). */
  list: rect(1, 1, 435, 16),
  /** The scroll control's own extent, `ChatScrollHud` `:101-111`: `position "0 0"`, `extent "435 80"`. */
  scroll: rect(0, 0, 435, 80),
  /** `GuiControl(GuiChatProfile)` `chatHud.gui:58-66`: the window, `position "19 445"`, `extent "435 80"`. */
  window: rect(19, 445, 435, 80)
} as const;

/** `MessageHud::open`'s `%offset = 6` (`messageHud.cs:11`). */
export const EDIT_OFFSET = 6;

/** `GuiTextEditCtrl(MessageHud_Edit)` `maxLength = "120"` (`chatHud.gui:46-48`). */
export const CHAT_MAX_LENGTH = 120;

/** `$pref::HudMessageLogSize` (`script:base/client/defaults.cs:19`). */
export const LOG_SIZE = 40;

/**
 * The message line's edit rectangle inside the frame, as `MessageHud::open` sets it (`messageHud.cs:36-39`): `x = labelWidth +
 * 14 + 6`, `width = frameWidth - (labelWidth + 14) - 2 * 6`, `y = 1` (`MessageHud_Edit.position "0 1"`, `chatHud.gui:37-39`).
 */
export const editRect = (labelWidth: number) => {
  const labelExtent = labelWidth + 14;

  return rect(
    labelExtent + EDIT_OFFSET,
    1,
    CHAT_RECTS.frame.width - labelExtent - 2 * EDIT_OFFSET,
    22
  );
};

/**
 * `ChatHudMessageProfile`'s colour table (`script:base/client/ui/customProfiles.cs:41-52`): entry 0 is `fontColor`, entries 1-6
 * are `fontColors[1..6]`; entry 5 is `200 200 50 200` (alpha 200). Index 0 is also what a reset (code 0xf) selects.
 */
export const CHAT_COLOURS = [
  [44, 172, 181],
  [4, 235, 105],
  [219, 200, 128],
  [77, 253, 95],
  [255, 245, 19],
  [200, 200, 50],
  [255, 100, 100]
] as const satisfies readonly (readonly [number, number, number])[];

/**
 * A control character as a colour index: stock `dglDrawText` remaps codes 1-7, 11, 12 and 14 to `colorTable[remap[c]]`
 * (`vendor/tge14/.../dgl/dgl.cc:241-266`, `remap = 0 0 1 2 3 4 5 6 0 0 0 7 8 0 9`); other characters are text.
 */
const REMAP: Readonly<Record<number, number>> = {
  1: 0,
  2: 1,
  3: 2,
  4: 3,
  5: 4,
  6: 5,
  7: 6,
  11: 7,
  12: 8,
  14: 9
};

/** One log line: its colour entry and its text (a leading colour code is already taken out). */
export type ChatLine = {
  readonly colour: number;
  readonly text: string;
};

/**
 * Reads a message as the log does: a leading colour code picks the colour (entries above 6 are unset in the profile:
 * default colour, `HYPOTHESIS` for the engine's unset slot), the rest is the text. `\cN` in a `.lng` string is the code
 * `N + 1` (the player-list research and the original frame agree: `\c2Welcome` is `fontColors[2]`, `219 200 128`).
 */
export const readLine = (message: string) => {
  const first = message.codePointAt(0) ?? 0;
  const entry = REMAP[first];

  if (entry === undefined) {
    return { colour: 0, text: message } satisfies ChatLine;
  }

  return {
    colour: entry < CHAT_COLOURS.length ? entry : 0,
    text: message.slice(1)
  } satisfies ChatLine;
};

/** The control character for colour entry `n` (`\cN`): the code `n + 1`. */
const colourCode = (entry: number) => String.fromCodePoint(entry + 1);

/** `Server_Welcome` (`lang:339`, `\c2Welcome %1.`), sent to the joining client (`script:base/server/clientConnection.cs:178`). */
export const welcomeMessage = (name: string) =>
  `${colourCode(2)}Welcome ${name}.`;

/** `Server_PlayerJoin` (`lang:340`, `\c1%1 has joined the room`), sent to the others (`clientConnection.cs:181`). */
export const joinMessage = (name: string) =>
  `${colourCode(1)}${name} has joined the room`;

/** `Server_GameStarted` (`lang:344`, `\c2%1 Started The Game!`), `serverMessageAll` at the lobby's start (`gamelobby.cs:369`). */
export const startedMessage = (name: string) =>
  `${colourCode(2)}${name} Started The Game!`;

/**
 * A chat message as the server sends it: all-chat is `'\x05%1: %2'` (colour entry 4), team chat `'\x04%1: %2'` (entry 3)
 * (`script:base/server/message.cs:51-65`). The text is cut to `$Pref::Server::MaxChatLen` there; the edit control's own
 * `maxLength` 120 is the bound the client enforces (`HYPOTHESIS` that the server pref is not smaller).
 */
export const chatMessage = (name: string, text: string, team: boolean) =>
  `${String.fromCodePoint(team ? 4 : 5)}${name}: ${text.slice(0, CHAT_MAX_LENGTH)}`;

/**
 * `MessageHud_Edit::eval` (`messageHud.cs:104-112`): the trimmed text, or null when empty (nothing is sent).
 * `trim` is the console's: leading and trailing blanks.
 */
export const outgoing = (typed: string) => {
  const text = typed.trim();

  return text === '' ? null : text.slice(0, CHAT_MAX_LENGTH);
};

/**
 * Adds a message to the log: `ChatHud::addLine` pops lines from the front while the log holds `HudMessageLogSize` or
 * more (`chatHud.cs:173-178`), then pushes the new one at the back (`:180`).
 */
export const pushLine = (log: readonly ChatLine[], message: string) => [
  ...log.slice(Math.max(0, log.length - LOG_SIZE + 1)),
  readLine(message)
];

/**
 * Wraps one line at `width`: break after the last space that fits; a word wider than the line is cut by characters.
 * `widthOf` is the font's string width. The engine's message vector wraps the same way (`HYPOTHESIS`: stock
 * `GuiMessageVectorCtrl`, not decompiled here).
 */
export const wrapLine = (
  text: string,
  width: number,
  widthOf: (text: string) => number
) => {
  const rows: string[] = [];
  let row = '';

  for (const word of text.split(/(?<= )/u)) {
    if (widthOf(row + word) <= width) {
      row += word;
      continue;
    }

    if (row !== '') {
      rows.push(row);
      row = '';
    }

    if (widthOf(word) <= width) {
      row = word;
      continue;
    }

    for (const character of word) {
      if (widthOf(row + character) > width && row !== '') {
        rows.push(row);
        row = '';
      }

      row += character;
    }
  }

  rows.push(row);

  return rows;
};

/**
 * The rows the window shows and where: every row is one font height tall (`lineSpacing 0`, `chatHud.gui:129`), the first at
 * `list.top`, and the log is scrolled to the bottom (`ChatScrollHud.scrollToBottom`, `chatHud.cs:131`), so a log taller than
 * the 80 px window loses its top rows. Returns each row's top in the window.
 */
export const rowTops = (rowCount: number, fontHeight: number) => {
  const content = CHAT_RECTS.list.top + rowCount * fontHeight;
  const scroll = Math.max(0, content - CHAT_RECTS.scroll.height);

  return Array.from(
    { length: rowCount },
    (_, index) => CHAT_RECTS.list.top + index * fontHeight - scroll
  );
};
