// spec: docs/specs/ui/design-system.md#shared-surfaces
// Frame: a hairline outline in the light frame colour, with the dark 8-unit foot along its bottom edge and the
// bottom-right corner cut at 45 degrees over 8 units (`playerlistHudBorderArray.png`). The cut is a `clip-path`, the
// foot an `::after` layer, so the frame's content box stays the element's own.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The frame's classes. */
export const frameRecipe = cva({
  base: 'relative box-border border-(length:--game-border-width-hairline) border-solid border-game-frame-line',
  defaultVariants: {
    chamfer: true,
    foot: true,
    preset: 'classic',
    theme: 'original'
  },
  variants: {
    ...baseVariants,
    chamfer: {
      false: '',
      true: '[clip-path:var(--game-clip-chamfer-bottom-right)]'
    },
    foot: {
      false: '',
      true: "after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-(--game-border-width-frame-foot) after:bg-(image:--game-gradient-frame-foot) after:content-['']"
    }
  }
});
