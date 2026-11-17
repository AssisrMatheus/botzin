// The player list (`PlayerListGui`, `script:base/client/ui/playerList.gui`) as the Classic HUD draws it (T-161): its
// rows from the snapshot's client lines, and the border's pieces as `GuiBitmapBorderCtrl::onRender` places them.
// Pure and allocation-light, so a Bun test states the numbers. Findings: `docs/research/play-gui.md` "Player list".
import type { MatchHud } from '../game-bus.ts';
import type { Rect } from './classic-layout.ts';

/** One client's line of the snapshot (`HudView.clients`). */
export type PlayerListClient = MatchHud['clients'][number];

/** One row of `PlayerListGuiList`. */
export type PlayerListRow = {
  /** The Botz column: `numPlayers`. */
  readonly bots: string;
  readonly id: number;
  /** The Name column: `@` for the admin, then the name without markup control characters. */
  readonly name: string;
  /** The Points column: `score`. */
  readonly points: string;
  /** Team 1 rows start with `\x02`, the profile's `fontColors[1]`; the colour stays for the whole row. */
  readonly red: boolean;
};

/** `HudTextProfile`: `fontColor` (`script:base/client/ui/customProfiles.cs:61`). */
export const ROW_COLOR = 'rgb(255 255 255)';

/** `HudTextProfile`: `fontColors["1"]`, which `\x02` selects (`customProfiles.cs:62`, `dglDrawTextN` remap `2 -> 1`). */
export const ROW_COLOR_TEAM1 = 'rgb(255 0 0)';

/** `ChatHudTextProfile.fontColor` (`customProfiles.cs:24`): the header's colour. */
export const HEADER_COLOR = 'rgb(255 245 19)';

/** The Arial 14 font of every profile here (`GuiDefaultProfile`, `defaultProfiles.cs:17`): glyph height in pixels. */
export const FONT_HEIGHT = 14;

/** A `GuiTextListCtrl` cell is `font height + 2` high (stock `guiTextListCtrl.cc` `setSize`). */
export const ROW_HEIGHT = FONT_HEIGHT + 2;

/** `columns = "0 89 133"` (`playerList.gui:68`) plus the 4 pixels the cell draws its text in (stock `onRenderCell`), from the list origin; widths are to the next column. */
export const COLUMNS = [
  { key: 'name', width: 85, x: 4 },
  { key: 'points', width: 44, x: 93 },
  { key: 'bots', width: 20, x: 137 }
] as const;

/**
 * Authored rectangles, absolute in the 800x600 root (`playerList.gui`): the border control (`:14-15`), the fill
 * bitmap inside it (`:26-27`, offset 2,0), the header text (`:79-80`, offset 7,2 in the fill; extent
 * `strWidth x (font height + 4)` by `ChatHudTextProfile`'s autosize, stock `guiTextCtrl.cc`) and the text list
 * (scroll at 0,20 in the fill, 1 pixel of `borderThickness`, list at 1,1: origin 4,61).
 */
export const LIST = {
  border: { height: 190, left: 0, top: 39, width: 160 },
  fill: { height: 190, left: 2, top: 39, width: 156 },
  header: { height: FONT_HEIGHT + 4, left: 9, top: 41, width: 142 },
  rows: { left: 4, top: 61 }
} as const satisfies Record<string, Partial<Rect>>;

/** The scroll's visible content (`playerList.gui:41` extent 156x170, less `borderThickness` 1 on each side). */
export const CONTENT = { height: 168, left: 3, top: 60, width: 154 } as const;

/** Rows that fit in the scroll control (the original scrolls; scroll bars are `alwaysOff`). */
export const VISIBLE_ROWS = Math.floor((CONTENT.height - 1) / ROW_HEIGHT);

/** `HYPOTHESIS` (stock `GuiMLTextCtrl::stripControlChars`): newlines, tabs and colour codes are dropped. */
export const stripMlControlChars = (value: string) =>
  // eslint-disable-next-line no-control-regex -- the control characters are exactly what the function strips
  value.replace(/[\u0001-\u000c\u000e-\u0011]/gu, '');

/**
 * The rows `PlayerListGui::update` keeps (`playerList.gui:105-117`): a row per connected client, text
 * `@name TAB score TAB numPlayers TAB order`, sorted numerically ascending on the fourth field (`sortNumerical("3", "1")`;
 * stock `numCompare`; ties keep the client id order here, the original's `qsort` leaves them unspecified).
 */
export const playerListRows = (clients: readonly PlayerListClient[]) =>
  clients
    .filter(({ connected }) => connected)
    .toSorted(
      (first, second) => first.order - second.order || first.id - second.id
    )
    .map(
      (client) =>
        ({
          bots: String(client.numPlayers),
          id: client.id,
          name: `${client.isAdmin ? '@' : ''}${stripMlControlChars(client.name)}`,
          points: String(client.score),
          red: client.team === 1
        }) satisfies PlayerListRow
    );

/** True when two client-line arrays draw the same rows (field by field, nothing allocated). */
export const clientsSame = (
  previous: readonly PlayerListClient[],
  next: readonly PlayerListClient[]
) => {
  if (previous === next) {
    return true;
  }

  if (previous.length !== next.length) {
    return false;
  }

  for (let index = 0; index < previous.length; index += 1) {
    const client = previous[index];
    const other = next[index];

    if (
      client?.connected !== other?.connected ||
      client?.id !== other?.id ||
      client?.isAdmin !== other?.isAdmin ||
      client?.name !== other?.name ||
      client?.numPlayers !== other?.numPlayers ||
      client?.order !== other?.order ||
      client?.score !== other?.score ||
      client?.team !== other?.team
    ) {
      return false;
    }
  }

  return true;
};

/** True when two snapshots' client lines draw the same list (field by field, nothing allocated). */
export const playerListSame = (
  previous: Pick<MatchHud, 'clients' | 'playerList'>,
  next: Pick<MatchHud, 'clients' | 'playerList'>
) =>
  previous.playerList === next.playerList &&
  clientsSame(previous.clients, next.clients);

/** The border bitmap `playerlistHudBorderArray.png` (22x12); its bitmap array is `constructBitmapArray`'s. */
export const BORDER_IMAGE = { height: 12, width: 22 } as const;

/**
 * The eight rectangles of the bitmap array in `GuiBitmapBorderCtrl`'s order (top left, top right, top, left, right,
 * bottom left, bottom, bottom right). Computed from the file with stock `GuiControlProfile::constructBitmapArray`
 * (separator colour `6 0 255` at pixel 0,0), run on the dev-only PNG by `work/t-161/border-array.py`.
 */
export const BORDER_ARRAY = [
  { height: 1, left: 0, top: 1, width: 9 },
  { height: 1, left: 10, top: 1, width: 2 },
  { height: 1, left: 13, top: 1, width: 9 },
  { height: 8, left: 0, top: 4, width: 1 },
  { height: 8, left: 2, top: 4, width: 1 },
  { height: 8, left: 4, top: 4, width: 4 },
  { height: 8, left: 9, top: 4, width: 4 },
  { height: 8, left: 14, top: 4, width: 8 }
] as const satisfies readonly Rect[];

/** One piece of the border: the source rectangle in the bitmap and the destination in the control. */
export type BorderPiece = { readonly destination: Rect; readonly source: Rect };

/** A source rectangle inset like stock `RectI::inset(x, y)`. */
const inset = (source: Rect, x: number, y: number) =>
  ({
    height: source.height - 2 * y,
    left: source.left + x,
    top: source.top + y,
    width: source.width - 2 * x
  }) satisfies Rect;

/**
 * The eight pieces of a border control `width` x `height` (stock `GuiBitmapBorderCtrl::onRender`): corners 1:1, edges
 * stretched between them from their source inset by one pixel along the edge.
 */
export const borderPieces = (width: number, height: number) => {
  const [topLeft, topRight, top, left, right, bottomLeft, bottom, bottomRight] =
    BORDER_ARRAY;

  return [
    { destination: { ...topLeft, left: 0, top: 0 }, source: topLeft },
    {
      destination: { ...topRight, left: width - topRight.width, top: 0 },
      source: topRight
    },
    {
      destination: {
        height: top.height,
        left: topLeft.width,
        top: 0,
        width: width - topLeft.width - topRight.width
      },
      source: inset(top, 1, 0)
    },
    {
      destination: {
        height: height - topLeft.height - bottomLeft.height,
        left: 0,
        top: topLeft.height,
        width: left.width
      },
      source: inset(left, 0, 1)
    },
    {
      destination: {
        height: height - topRight.height - bottomRight.height,
        left: width - right.width,
        top: topRight.height,
        width: right.width
      },
      source: inset(right, 0, 1)
    },
    {
      destination: {
        ...bottomLeft,
        left: 0,
        top: height - bottomLeft.height
      },
      source: bottomLeft
    },
    {
      destination: {
        height: bottom.height,
        left: bottomLeft.width,
        top: height - bottom.height,
        width: width - bottomLeft.width - bottomRight.width
      },
      source: inset(bottom, 1, 0)
    },
    {
      destination: {
        ...bottomRight,
        left: width - bottomRight.width,
        top: height - bottomRight.height
      },
      source: bottomRight
    }
  ] as const satisfies readonly BorderPiece[];
};
