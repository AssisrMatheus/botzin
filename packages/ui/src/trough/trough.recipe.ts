// spec: docs/specs/ui/design-system.md#shared-surfaces
// Trough: the chat input's grey strip, recessed by a 3-unit shadow on its left and bottom only
// (`bottom.png` 106..799 x 0..16).
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The trough's classes. */
export const troughRecipe = cva({
  base: 'relative box-border bg-game-trough shadow-game-trough',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});
