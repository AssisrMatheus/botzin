// spec: docs/specs/ui/design-system.md#shared-surfaces
// TextField: the classic menus' `GuiTextEditCtrl` (`customProfiles.cs:371-395, 430-432`, `defaultProfiles.cs:202-218`).
// Standalone fields (`inset`) draw the menus' cyan input well (`bg_lobby.png`, `--game-color-display-face-input`) with
// an indigo hairline rim (`--game-color-display-rim`); authored-art fields (`embedded`) stay transparent (`opaque = "0"`)
// over painted background slots (`bg_login.png`, `bg_addfriend.png`, `bg_creategame.png`, `bg_lobby.png`).
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** Supported surface styles for `TextField`. */
export const TEXT_FIELD_SURFACES = ['inset', 'embedded'] as const;

/** A `TextField` surface variant. */
export type TextFieldSurface = (typeof TEXT_FIELD_SURFACES)[number];

/** Original `GuiControlProfile` typography presets for `TextField`. */
export const TEXT_FIELD_PROFILES = [
  'body',
  'chat',
  'digital',
  'digital-lg'
] as const;

/** A `TextField` typography profile variant. */
export type TextFieldProfile = (typeof TEXT_FIELD_PROFILES)[number];

/** Supported height presets for `TextField`. */
export const TEXT_FIELD_SIZES = ['md', 'sm', 'fill'] as const;

/** A `TextField` height variant. */
export type TextFieldSize = (typeof TEXT_FIELD_SIZES)[number];

/** The text field's classes. */
export const textFieldRecipe = cva({
  base: 'box-border block min-w-0 appearance-none rounded-none py-(--game-space-input-text-y) text-(--gui-text-field-fg) caret-(--gui-text-field-fg) [--gui-text-field-fg:var(--game-color-fg-default)] selection:bg-game-display-rim selection:text-game-fg-inverse placeholder:text-game-fg-display-dim outline-none focus-visible:outline-(length:--game-border-width-hairline) focus-visible:outline-solid focus-visible:outline-game-fg-inverse data-disabled:cursor-not-allowed data-disabled:text-game-fg-muted data-disabled:opacity-65 aria-invalid:border-game-team-1',
  defaultVariants: {
    preset: 'classic',
    profile: 'body',
    size: 'md',
    surface: 'inset',
    theme: 'original'
  },
  variants: {
    ...baseVariants,
    profile: {
      body: 'typo-body',
      chat: 'typo-motd',
      digital: 'typo-menu-value',
      'digital-lg': 'typo-menu-value-lg'
    },
    size: {
      fill: 'h-full w-full',
      md: 'h-(--game-size-button-height)',
      sm: 'h-(--game-size-button-height-sm)'
    },
    surface: {
      embedded: 'border-0 bg-transparent px-1',
      inset:
        'border-(length:--game-border-width-hairline) border-solid border-(--gui-text-field-border) bg-(--gui-text-field-bg) px-2 [box-shadow:inset_var(--game-space-unit)_var(--game-space-unit)_0_var(--game-color-display-rim),inset_calc(-1*var(--game-space-unit))_calc(-1*var(--game-space-unit))_0_var(--game-color-button-face-top)] [--gui-text-field-bg:var(--game-color-display-face-input)] [--gui-text-field-border:var(--game-color-display-rim)] data-readonly:bg-game-display-face-soft'
    }
  }
});
