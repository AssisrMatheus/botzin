// spec: docs/specs/ui/hud.md#score
// Score: the top bar's first section (`top.png` 0..160 x 0..39, T-409): two displays with the team totals, the team
// labels above them and the separator icon between them. Paint comes from the synthetic tokens of its group (`synthetic.css`).
import { GAME_COMPONENTS } from '@botzin/design-system/components';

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
  bar: 'absolute [--gui-bar-bg:var(--game-score-bg)] [--gui-bar-bevel:var(--game-score-bevel)]',
  display:
    'absolute [--gui-display-face:var(--game-score-display-bg)] [--gui-display-shadow:var(--game-score-display-shadow)]',
  divider: 'absolute bg-game-score-divider',
  icon: 'absolute',
  /** The labels keep the halo the original bakes around them: light around red, dark around white (T-415 fix). */
  label1:
    'absolute whitespace-nowrap text-game-score-label-team-1-fg [text-shadow:var(--game-score-label-1-halo)]',
  label2:
    'absolute whitespace-nowrap text-game-score-label-team-2-fg [text-shadow:var(--game-score-label-2-halo)]',
  value1:
    'absolute flex items-center justify-center whitespace-nowrap text-game-score-team-1-fg',
  value2:
    'absolute flex items-center justify-center whitespace-nowrap text-game-score-team-2-fg'
} as const;

/**
 * The cached font the scores draw their digits with in development (the manifest's value `glyphs`:
 * `Ozone_24`, T-422): the container loads it and passes it as `digitFont`.
 */
export const SCORE_DIGIT_FONT: string = GAME_COMPONENTS.Score.values[0].glyphs;
