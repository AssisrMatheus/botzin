// spec: docs/specs/ui/design-system.md#shared-surfaces
// Divider: the 1-unit line between sections, dark grey in the top bar (`top.png` x 160, 318, 685) and black in the
// bottom bar (`bottom.png` x 105, 447, row 17). Built on ui-sdk's Separator, which sets `data-orientation`.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The divider's classes. */
export const dividerRecipe = cva({
  base: 'block shrink-0 border-0 data-[orientation=horizontal]:h-(--game-border-width-hairline) data-[orientation=horizontal]:w-full data-[orientation=vertical]:w-(--game-border-width-hairline) data-[orientation=vertical]:self-stretch',
  defaultVariants: { preset: 'classic', theme: 'original', tone: 'divider' },
  variants: {
    ...baseVariants,
    tone: {
      divider: 'bg-game-divider',
      rule: 'bg-game-rule'
    }
  }
});
