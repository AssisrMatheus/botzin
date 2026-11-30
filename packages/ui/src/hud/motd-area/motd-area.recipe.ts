// spec: docs/specs/ui/hud.md#motdarea
// MOTDArea: the top bar's third section (`top.png` 319..685 x 0..39, T-409): the broadcast display. The text list is
// the original's `infoInGameBroadCastList` (`playGui.gui:237-258`), a scroll control 351x30 at 326,4 with the text at
// 1,1; it shows its last lines. Paint comes from the synthetic tokens of its group (`synthetic.css`).
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** The element's classes. */
export const motdAreaRecipe = cva({
  base: 'relative box-border shrink-0 overflow-hidden select-none',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The classes of each part. */
export const motdAreaParts = {
  bar: 'absolute [--gui-bar-bg:var(--game-motd-bg)] [--gui-bar-bevel:var(--game-motd-bevel)]',
  display:
    'absolute [--gui-display-face:var(--game-motd-display-bg)] [--gui-display-shadow:var(--game-motd-display-shadow)]',
  divider: 'absolute bg-game-motd-divider',
  /** A line wraps to at most two rows (14-unit leading, two fill the 29-unit window), then ends in an ellipsis. */
  line: 'line-clamp-2 overflow-hidden break-words whitespace-pre-wrap',
  lines: 'block',
  /**
   * The scroll control's window: the lines start at the top and, once they overflow, the newest stays in view at the
   * bottom. The window is a reversed column holding one block of lines, aligned `safe flex-end`: the top while the block
   * fits, its own start (the bottom) once it overflows, so it spills out of the top. No script measures it.
   */
  list: 'absolute flex flex-col-reverse overflow-hidden text-game-motd-fg [justify-content:safe_flex-end]'
} as const;

/** The list's window, `scroll` of `playGui.gui:237-258` (326,4 351x30) less its 1,1 text offset, in frame units. */
export const MOTD_LIST_RECT = [327, 5, 350, 29] as const;
