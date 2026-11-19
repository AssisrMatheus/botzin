// spec: docs/specs/ui/components.md#gameroot
// The token root every screen of components sits in: it carries the theme and preset attributes the design system
// keys its tokens on (ADR 0036), `data-game-ui`, which scopes the app's Tailwind, ui-sdk and preflight styles to the new
// UI (ADR 0037), and `game-grid`, which makes one Tailwind spacing step one unit of the 800x600 frame.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The root's classes. */
export const rootRecipe = cva({
  base: 'game-grid',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});
