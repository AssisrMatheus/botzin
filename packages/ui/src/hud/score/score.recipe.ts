// spec: docs/specs/ui/hud.md#score
// Score: the top bar's first section (`top.png` 0..160 x 0..39, T-409): two displays with the team totals, the team
// labels above them and the separator icon between them. Paint comes from the synthetic tokens of its group (`synthetic.css`).
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** The element's classes: a box of its measured size, its parts placed inside it. */
export const scoreRecipe = cva({
  base: 'relative box-border shrink-0 overflow-hidden select-none',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The classes of each part, on the shared blocks. */
export const scoreParts = {
  bar: 'absolute [--gui-bar-bg:var(--game-score-bg)]',
  display:
    'absolute [--gui-display-face:var(--game-score-display-bg)] [--gui-display-shadow:var(--game-score-display-shadow)]',
  divider: 'absolute bg-game-score-divider',
  icon: 'absolute',
  label1: 'absolute whitespace-nowrap text-game-score-label-team-1-fg',
  label2: 'absolute whitespace-nowrap text-game-score-label-team-2-fg',
  value1:
    'absolute flex items-center justify-center whitespace-nowrap text-game-score-team-1-fg',
  value2:
    'absolute flex items-center justify-center whitespace-nowrap text-game-score-team-2-fg'
} as const;
