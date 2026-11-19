// spec: docs/specs/ui/design-system.md#shared-surfaces
// Panel: a surface that holds other parts. `steel` is the menus' brushed-steel panel with 4-unit round corners
// (`lobby/bg_lobby.png`); `scrim` is the see-through panel behind the leaderboard and the chat (black at 100/255);
// `backdrop` is the menus' page colour.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The panel's classes. */
export const panelRecipe = cva({
  base: 'relative box-border',
  defaultVariants: { preset: 'classic', theme: 'original', tone: 'steel' },
  variants: {
    ...baseVariants,
    tone: {
      backdrop: 'bg-game-bg-backdrop text-game-fg-inverse',
      scrim: 'bg-game-bg-scrim',
      steel:
        'rounded-game-panel bg-game-metal bg-(image:--game-pattern-brushed) text-game-fg-default'
    }
  }
});
