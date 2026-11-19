// spec: docs/specs/ui/design-system.md#shared-surfaces
// Slot: a tray field that holds one picture; black when idle, the lime display face with its rings when mounted
// (`weapons/singlecannon_n.png`, `_d.png`). The state is the `data-mounted` attribute, so a caller (or CSS) changes it
// without a re-render of the recipe.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The slot's classes. */
export const slotRecipe = cva({
  base: 'relative box-border grid place-items-center overflow-hidden bg-game-slot data-mounted:bg-game-display-face-active data-mounted:shadow-game-display-active',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});
