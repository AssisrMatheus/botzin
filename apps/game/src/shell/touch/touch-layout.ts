// spec: docs/specs/ui/touch.md#layout-nothing-overlaps
// Where every touch zone is, in CSS pixels of the stage, from the same sources the HUD places itself by: the 4:3 Classic
// box (`classicBox`, ADR 0023), the HUD elements' boxes (`GAME_COMPONENTS`), the canvas radar (`radarRect`) and wind
// arrow (`windArrowRect`). The top bars keep the stage's top edge and the bottom bars its bottom edge on a stage taller than 4:3. On a stage wider than 4:3 the leaderboard and the chat log keep the stage's left edge and the
// radar and wind its right edge (`hud.md#layout`), so these do too. One pure function writes every rectangle into a
// preallocated `Float32Array`: the pointer recogniser reads it on every press with no allocation, and it is computed
// again only when the stage changes size or the player list opens or closes. The HUD's user multiplier (Ctrl +/-) is a
// keyboard shortcut and stays 1 on a touch-only device, so the canvas zoom is 1 here.
import { GAME_COMPONENTS } from '@botzin/design-system/components';

import { classicBox } from '../hud/classic-layout.ts';
import { radarRect } from '../hud/radar-rule.ts';

/** The zones, in the order they sit in the layout array (four floats each: x0, x1, y0, y1). */
export const ZONE = {
  /** The Aim readout extended to the stage's left edge: a tap cycles the trajectory mode. */
  aim: 10,
  /** The bottom bars, full width: no gesture starts there unless a tap zone above claims it. */
  bottom: 13,
  /** CANCEL's drawn square (72 px), on the left while FIRE is held. */
  cancel: 14,
  /** CANCEL's hit square (88 px), centred on the drawn one. */
  cancelHit: 15,
  /** The chat log: a tap opens chat to all, a long press to the team. */
  chat: 7,
  /** FIRE's drawn square (72 px). */
  fire: 2,
  /** FIRE's hit square (88 px), centred on the drawn one. */
  fireHit: 3,
  /** The free canvas between the bars: look, pinch and double tap everywhere no other zone claims. */
  free: 1,
  /** The weapon tray: a tap equips the nearest filled slot, a swipe cycles, a long press hands over to the next bot. */
  inventory: 9,
  /** The open player list; empty while it is closed. */
  leaderboard: 11,
  /** MENU (44 px), left of the radar. */
  menu: 4,
  /** The floating stick's zone (the `touch.stick` lever; off by default): the left 40% of the free canvas, above the chat log, below the list. */
  move: 0,
  /** The canvas radar. */
  radar: 5,
  /** Score and TeamBalance, down to at least 44 px: a tap toggles the player list. */
  score: 8,
  /** The top bars, full width. */
  top: 12,
  /** The canvas wind arrow with its speed text. */
  wind: 6
} as const;

/** A zone id. */
export type ZoneId = (typeof ZONE)[keyof typeof ZONE];

/** How many zones the layout holds. */
export const ZONE_COUNT = 16;

/** The floats one layout takes. */
export const LAYOUT_FLOATS = ZONE_COUNT * 4;

/** A portrait stage narrower than this shows the rotate hint instead of any touch element (design section 10, OPEN 4). */
export const ROTATE_BELOW = 480;

/** The sizes the layout places, in CSS pixels (`touch-levers.ts` changes FIRE's through `touchLayout`'s argument). */
export const TOUCH_SIZES = {
  /** FIRE's drawn square. */
  fire: 72,
  /** FIRE's hit square. */
  fireHit: 88,
  /** The gap between neighbouring zones. */
  gap: 8,
  /** MENU's square. */
  menu: 44,
  /** The least height of the Score tap zone and the top of the free canvas. */
  minTarget: 44,
  /** FIRE's right edge from the stage's right edge. */
  rightInset: 16,
  /** The share of the stage width Z-MOVE takes. */
  stickShare: 0.4
} as const;

/** The wind arrow with its speed text below, in frame units (`playGui.gui:312` arrow; the text under it to the bar). */
const WIND_UNITS = { bottom: 513, left: 700, right: 800, top: 385 } as const;

/** Frame rows the layout uses (`playGui.gui`; `docs/specs/ui/hud.md#layout`). */
const ROWS = {
  /** The top bars' bottom edge. */
  barTop: 40,
  /** The bottom bars' top edge (the Inventory's top). */
  bottom: GAME_COMPONENTS.Inventory.box[1],
  /** The frame's height. */
  frame: 600,
  /** The radar's bottom edge; FIRE's centre is the middle of the gap between it and the wind's top (385). */
  radarBottom: 180
} as const;

/**
 * Writes one zone.
 * @param out the layout
 * @param zone the zone
 * @param x0 left
 * @param x1 right
 * @param y0 top
 * @param y1 bottom
 */
const put = (
  out: Float32Array,
  zone: ZoneId,
  x0: number,
  x1: number,
  y0: number,
  y1: number
) => {
  const at = zone * 4;
  out[at] = x0;
  out[at + 1] = x1;
  out[at + 2] = y0;
  out[at + 3] = y1;
};

/**
 * Whether a stage shows the rotate hint: touch-only is the caller's condition; this is the shape (portrait, narrower than
 * {@link ROTATE_BELOW}).
 * @param stageWidth the stage width
 * @param stageHeight the stage height
 * @returns whether the rotate hint covers the stage
 */
export const showsRotateHint = (stageWidth: number, stageHeight: number) =>
  stageWidth < ROTATE_BELOW && stageHeight > stageWidth;

/**
 * Computes every zone for a stage. A stage that shows the rotate hint gets empty zones (nothing is created).
 * @param stageWidth the stage width in CSS pixels
 * @param stageHeight the stage height in CSS pixels
 * @param playerListOpen whether the player list shows (it pushes Z-MOVE down)
 * @param out the layout to write, `LAYOUT_FLOATS` long
 * @param fireSize FIRE's drawn size (the `touch.fireSize` lever); its hit square is 16 px larger
 * @returns `out`
 */
export const touchLayout = (
  stageWidth: number,
  stageHeight: number,
  playerListOpen: boolean,
  out: Float32Array,
  fireSize: number = TOUCH_SIZES.fire
): Float32Array => {
  out.fill(0);
  if (
    !(stageWidth > 0 && stageHeight > 0) ||
    showsRotateHint(stageWidth, stageHeight)
  )
    return out;
  const box = classicBox(stageWidth, stageHeight);
  const s = box.scale;
  const left = box.left;
  /**
   * A frame row of a top-anchored control in stage pixels: from the stage's top edge (`hud.md#layout`).
   * @param units the row in frame units
   * @returns the stage y
   */
  const topRow = (units: number) => units * s;
  /**
   * A frame row of a bottom-anchored control in stage pixels: from the stage's bottom edge, the way the HUD keeps its
   * bottom bar there on a stage taller than 4:3.
   * @param units the row in frame units
   * @returns the stage y
   */
  const bottomRow = (units: number) => stageHeight - (ROWS.frame - units) * s;
  const sizes = TOUCH_SIZES;
  const barBottom = topRow(ROWS.barTop);
  const freeTop = Math.max(barBottom, sizes.minTarget);
  const freeBottom = bottomRow(ROWS.bottom);
  const frameBottom = stageHeight;

  const radar = radarRect(stageWidth, stageHeight);
  put(
    out,
    ZONE.radar,
    radar.left,
    radar.left + radar.width,
    radar.top,
    radar.top + radar.height
  );
  // Kept at the stage's right edge, as the canvas draws the arrow (`windArrowRect`, `zoomedRect` at zoom 1).
  put(
    out,
    ZONE.wind,
    stageWidth - (WIND_UNITS.right - WIND_UNITS.left) * s,
    stageWidth,
    bottomRow(WIND_UNITS.top),
    bottomRow(WIND_UNITS.bottom)
  );

  // The leaderboard and the chat log keep the stage's left edge.
  const board = GAME_COMPONENTS.GameLeaderboard.box;
  const leaderboardBottom = topRow(board[1] + board[3]);
  if (playerListOpen)
    put(
      out,
      ZONE.leaderboard,
      board[0] * s,
      (board[0] + board[2]) * s,
      topRow(board[1]),
      leaderboardBottom
    );
  const chat = GAME_COMPONENTS.ChatWindow.box;
  put(
    out,
    ZONE.chat,
    chat[0] * s,
    (chat[0] + chat[2]) * s,
    bottomRow(chat[1]),
    bottomRow(chat[1] + chat[3])
  );

  // Score and TeamBalance: the box's top left, down to at least the least target height.
  const score = GAME_COMPONENTS.Score.box;
  const balance = GAME_COMPONENTS.TeamBalance.box;
  put(
    out,
    ZONE.score,
    left + score[0] * s,
    left + (balance[0] + balance[2]) * s,
    0,
    Math.max(topRow(score[1] + score[3]), sizes.minTarget)
  );
  const tray = GAME_COMPONENTS.Inventory.box;
  put(
    out,
    ZONE.inventory,
    left + tray[0] * s,
    left + (tray[0] + tray[2]) * s,
    bottomRow(tray[1]),
    bottomRow(tray[1] + tray[3])
  );
  // The aim readout, extended to the stage's left edge.
  const aim = GAME_COMPONENTS.AimDirection.box;
  put(
    out,
    ZONE.aim,
    0,
    left + (aim[0] + aim[2]) * s,
    bottomRow(aim[1]),
    bottomRow(aim[1] + aim[3])
  );
  put(out, ZONE.top, 0, stageWidth, 0, barBottom);
  put(out, ZONE.bottom, 0, stageWidth, freeBottom, frameBottom);

  // MENU: right edge one gap left of the radar, top one gap below the top bars.
  const menuRight = radar.left - sizes.gap;
  const menuTop = barBottom + sizes.gap;
  put(
    out,
    ZONE.menu,
    menuRight - sizes.menu,
    menuRight,
    menuTop,
    menuTop + sizes.menu
  );
  // FIRE: right edge inset from the stage edge, centred in the gap between the radar (top-anchored) and the wind (bottom-anchored).
  const fireRight = stageWidth - sizes.rightInset;
  const fireX = fireRight - fireSize / 2;
  const fireY = (topRow(ROWS.radarBottom) + bottomRow(WIND_UNITS.top)) / 2;
  const fireHit = fireSize + (sizes.fireHit - sizes.fire);
  put(
    out,
    ZONE.fire,
    fireRight - fireSize,
    fireRight,
    fireY - fireSize / 2,
    fireY + fireSize / 2
  );
  put(
    out,
    ZONE.fireHit,
    fireX - fireHit / 2,
    fireX + fireHit / 2,
    fireY - fireHit / 2,
    fireY + fireHit / 2
  );

  // The free canvas, and Z-MOVE in its left share: below the list (when open), above the chat log, one gap from each.
  put(out, ZONE.free, 0, stageWidth, freeTop, freeBottom);
  const moveTop =
    Math.max(freeTop, playerListOpen ? leaderboardBottom : 0) + sizes.gap;
  const moveBottom = bottomRow(chat[1]) - sizes.gap;
  put(out, ZONE.move, 0, stageWidth * sizes.stickShare, moveTop, moveBottom);

  // CANCEL mirrors FIRE on the left (the same size and inset), at FIRE's height, kept inside Z-MOVE's rows so it never
  // meets the open list or the chat log.
  const cancelHitSize = fireHit;
  const cancelX = sizes.rightInset + fireSize / 2;
  const cancelY =
    moveBottom - moveTop >= cancelHitSize
      ? Math.min(
          moveBottom - cancelHitSize / 2,
          Math.max(moveTop + cancelHitSize / 2, fireY)
        )
      : (moveTop + moveBottom) / 2;
  put(
    out,
    ZONE.cancel,
    cancelX - fireSize / 2,
    cancelX + fireSize / 2,
    cancelY - fireSize / 2,
    cancelY + fireSize / 2
  );
  put(
    out,
    ZONE.cancelHit,
    cancelX - cancelHitSize / 2,
    cancelX + cancelHitSize / 2,
    cancelY - cancelHitSize / 2,
    cancelY + cancelHitSize / 2
  );
  return out;
};

/**
 * Whether a point is inside a zone (left and top edges in, right and bottom out).
 * @param layout the layout
 * @param zone the zone
 * @param x the stage x
 * @param y the stage y
 * @returns whether it is inside
 */
export const inZone = (
  layout: Float32Array,
  zone: ZoneId,
  x: number,
  y: number
) => {
  const at = zone * 4;
  return (
    x >= (layout[at] ?? 0) &&
    x < (layout[at + 1] ?? 0) &&
    y >= (layout[at + 2] ?? 0) &&
    y < (layout[at + 3] ?? 0)
  );
};
