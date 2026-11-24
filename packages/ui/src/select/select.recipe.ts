// spec: docs/specs/ui/design-system.md#shared-surfaces
// Select: the classic menus' `GuiPopUpMenuCtrl` (`defaultProfiles.cs:264-279`, `guiPopUpCtrl.cc:424-459`) styled with
// Botzin's metallic button bevel (`menu/common/b01_n.png`), scroll-arrow palette (`botzinScroll.png`), and azure/indigo
// display highlights (`--game-color-display-rim`).
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** Supported trigger surfaces for `SelectTrigger`. */
export const SELECT_SURFACES = ['silver', 'display'] as const;

/** A `SelectTrigger` surface variant. */
export type SelectSurface = (typeof SELECT_SURFACES)[number];

/** Supported trigger heights for `SelectTrigger`. */
export const SELECT_SIZES = ['md', 'sm'] as const;

/** A `SelectTrigger` height variant. */
export type SelectSize = (typeof SELECT_SIZES)[number];

/** The select label's classes. */
export const selectLabelRecipe = cva({
  base: 'block select-none typo-heading text-game-fg-default data-disabled:text-game-fg-muted',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The select trigger's classes: raised when closed, lowered when open (`GuiPopUpMenuCtrl::onRender`). */
export const selectTriggerRecipe = cva({
  base: 'group relative box-border inline-flex after:content-none w-full min-w-0 cursor-default select-none items-center justify-between gap-0 whitespace-nowrap rounded-none border-(length:--game-border-width-hairline) border-solid border-game-display-rim pl-2 pr-0 text-left typo-body text-game-fg-default outline-none hover:text-game-fg-interactive-hover focus-visible:outline-(length:--game-border-width-hairline) focus-visible:outline-solid focus-visible:outline-game-fg-inverse data-open:text-game-fg-interactive-hover data-open:[box-shadow:inset_var(--game-space-unit)_var(--game-space-unit)_0_var(--game-color-button-edge-low),inset_calc(-1*var(--game-space-unit))_calc(-1*var(--game-space-unit))_0_var(--game-color-button-face-top)] data-disabled:cursor-not-allowed data-disabled:text-game-fg-interactive-inactive data-disabled:hover:text-game-fg-interactive-inactive data-placeholder:text-game-fg-display-dim',
  defaultVariants: {
    preset: 'classic',
    size: 'md',
    surface: 'silver',
    theme: 'original'
  },
  variants: {
    ...baseVariants,
    size: {
      md: 'h-(--game-size-button-height)',
      sm: 'h-(--game-size-button-height-sm)'
    },
    surface: {
      display:
        'bg-(--gui-select-trigger-bg) [box-shadow:inset_var(--game-space-unit)_var(--game-space-unit)_0_var(--game-color-display-rim),inset_calc(-1*var(--game-space-unit))_calc(-1*var(--game-space-unit))_0_var(--game-color-button-face-top)] [--gui-select-trigger-bg:var(--game-color-display-face-input)]',
      silver:
        'bg-game-button-face bg-(image:--game-gradient-button-face) shadow-game-bevel-raised'
    }
  }
});

/** The select value text inside the trigger. */
export const selectValueRecipe = cva({
  base: 'h-full min-w-0 flex-1 pr-2 group-data-open:translate-x-(--game-space-unit) group-data-open:translate-y-(--game-space-unit)',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The bevelled dropdown arrow cap inside the trigger (`botzinScroll.png` down-arrow button). */
export const selectArrowRecipe = cva({
  base: 'inline-flex h-full w-(--game-size-button-height-sm) shrink-0 items-center justify-center border-l-(length:--game-border-width-hairline) border-solid border-game-display-rim bg-game-button-face bg-(image:--game-gradient-button-face) shadow-game-bevel-raised text-current leading-none group-data-open:[box-shadow:inset_var(--game-space-unit)_var(--game-space-unit)_0_var(--game-color-button-edge-low),inset_calc(-1*var(--game-space-unit))_calc(-1*var(--game-space-unit))_0_var(--game-color-button-face-top)]',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The popup list's classes: framed metallic sheet matching `GuiPopUpMenuProfile`. */
export const selectContentRecipe = cva({
  base: 'z-(--game-z-popup) box-border min-w-(--anchor-width) max-h-(--available-height) overflow-y-auto rounded-none border-(length:--game-border-width-hairline) border-solid border-game-display-rim bg-(--gui-select-popup-bg) p-1 text-game-fg-default shadow-game-bevel-raised outline-none [--gui-select-popup-bg:var(--game-color-button-face)]',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** One option item inside the popup list. */
export const selectItemRecipe = cva({
  base: 'relative flex cursor-default select-none items-center justify-between gap-2 rounded-none px-2 py-1 typo-body text-game-fg-default outline-none data-highlighted:bg-game-display-rim data-highlighted:text-game-fg-inverse data-selected:font-bold data-selected:text-game-fg-interactive-hover data-highlighted:data-selected:text-game-fg-inverse data-disabled:cursor-not-allowed data-disabled:text-game-fg-muted',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The selected item check indicator. */
export const selectItemIndicatorRecipe = cva({
  base: 'shrink-0 leading-none text-current',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});
