// spec: docs/specs/ui/hud.md#gameleaderboard
// GameLeaderboard: the player list (`PlayerListGui`, `script:base/client/ui/playerList.gui`) at 0,39 160x190: a scrim in
// a hairline frame with a foot and a chamfered corner (`playerlistHudBorderArray.png`, T-409), the header line and one
// row per player in three columns. Paint comes from the synthetic tokens of its group (`synthetic.css`).
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** The element's classes. */
export const gameLeaderboardRecipe = cva({
  base: 'relative box-border shrink-0 overflow-hidden select-none',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The classes of each part. */
export const gameLeaderboardParts = {
  /** A cell: the text 3 units in (stock `onRenderCell` insets 4; the browser's glyphs sit 1 unit further in, T-415 fix). */
  cell: 'overflow-hidden pl-3',
  fill: 'absolute bg-(--game-leaderboard-bg)',
  frame: 'absolute',
  /** The header line, its cell centred in the control as a stock `GuiTextCtrl` draws it. */
  header:
    'absolute flex items-center overflow-hidden whitespace-pre text-game-leaderboard-header-fg',
  list: 'absolute m-0 list-none overflow-hidden p-0',
  /**
   * One row: `columns = "0 89 133"` (`playerList.gui:68`), a cell `font height + 2` high (stock `guiTextListCtrl.cc`),
   * the font's 14-unit cell centred in it.
   */
  row: 'typo-body grid h-16 grid-cols-[calc(89*var(--game-space-unit))_calc(44*var(--game-space-unit))_1fr] items-center whitespace-pre data-[team="1"]:text-game-leaderboard-row-team-1-fg data-[team="2"]:text-game-leaderboard-row-team-2-fg'
} as const;
