// spec: docs/specs/ui/design-system.md#shared-surfaces
// Bar: a section of the brushed-steel HUD bars, lit at its left edge and darker to its right, with a faint brushing
// laid over (`top.png` and `bottom.png` section faces). The paint is one custom property, `--gui-bar-bg`, so a HUD
// component sets its own recipe (`--game-score-bg`) and keeps the rest of the block.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The bar's classes. */
export const barRecipe = cva({
  base: 'relative box-border overflow-hidden bg-(image:--gui-bar-bg)',
  defaultVariants: { level: 'top', preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    level: {
      bottom:
        '[--gui-bar-bg:var(--game-pattern-brushed),linear-gradient(to_right,var(--game-color-metal-low),var(--game-color-metal-low-shadow))]',
      top: '[--gui-bar-bg:var(--game-pattern-brushed),linear-gradient(to_right,var(--game-color-metal-lit),var(--game-color-metal))]'
    }
  }
});
