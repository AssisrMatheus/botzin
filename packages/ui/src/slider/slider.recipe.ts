// spec: docs/specs/ui/classic-menu.md#options-access
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The classic Options track and numeric reading share a row in the blue display. */
export const sliderRecipe = cva({
  base: 'grid min-w-0 grid-cols-[minmax(32px,1fr)_minmax(24px,30%)] items-center gap-6 text-game-fg-display data-[disabled]:opacity-50',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});
