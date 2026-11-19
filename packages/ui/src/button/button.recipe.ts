// spec: docs/specs/ui/design-system.md#shared-surfaces
// Button: the menus' silver button, a vertical ramp with a 1-unit raised bevel (`menu/common/b01_n.png` 69x22,
// `b00_n.png` 67x19). Its states are the tokens': blue text on hover (`b01_h.png`), grey text when inactive
// (`lobby/b01_i.png`), which ui-sdk's Button reports as `data-disabled` (and `data-pending` while its action runs).
// The pressed face is not measured yet (design-system spec, "Shared surfaces").
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The button's classes. */
export const buttonRecipe = cva({
  base: 'relative box-border inline-flex cursor-default select-none items-center justify-center whitespace-nowrap border-0 bg-game-button-face bg-(image:--game-gradient-button-face) px-4 text-game-fg-default shadow-game-bevel-raised typo-heading outline-none hover:text-game-fg-interactive-hover focus-visible:outline-(length:--game-border-width-hairline) focus-visible:outline-solid focus-visible:outline-game-display-rim data-disabled:text-game-fg-interactive-inactive data-pending:text-game-fg-interactive-inactive data-disabled:hover:text-game-fg-interactive-inactive',
  defaultVariants: { preset: 'classic', size: 'md', theme: 'original' },
  variants: {
    ...baseVariants,
    size: {
      md: 'h-(--game-size-button-height)',
      sm: 'h-(--game-size-button-height-sm)'
    }
  }
});
