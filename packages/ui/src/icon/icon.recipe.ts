// spec: docs/specs/ui/design-system.md#icon-atlases
// AtlasIcon: one icon from a context atlas on a real element (owner, T-403: pictorial art only; surfaces, frames and
// labels stay DOM). Its box, background and cell offset come from `atlasIconStyle` (`@botzin/design-system/atlases`),
// in layer units, so the Classic scale layer scales it with the rest.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The icon's classes. */
export const iconRecipe = cva({
  base: 'inline-block shrink-0 align-top',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});
