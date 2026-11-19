// spec: docs/specs/ui/design-system.md#shared-surfaces
// Display: a blue screen set into the metal, a flat face with three inset rings per side and a 4-unit indigo glow
// (`top.png` 96..153 x 13..35). Each HUD display has its own face (`face`); `active` is the lime face of a mounted
// slot. The face and the shadow are custom properties (`--gui-display-face`, `--gui-display-shadow`) a HUD component
// may point at its synthetic tokens.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The display's classes. */
export const displayRecipe = cva({
  base: 'relative box-border bg-(--gui-display-face) text-game-fg-display shadow-(--gui-display-shadow) [--gui-display-shadow:var(--game-shadow-display)]',
  defaultVariants: { face: 'default', preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    face: {
      active:
        '[--gui-display-face:var(--game-color-display-face-active)] [--gui-display-shadow:var(--game-shadow-display-active)]',
      bright: '[--gui-display-face:var(--game-color-display-face-bright)]',
      deep: '[--gui-display-face:var(--game-color-display-face-deep)]',
      default: '[--gui-display-face:var(--game-color-display-face)]',
      input: '[--gui-display-face:var(--game-color-display-face-input)]',
      light: '[--gui-display-face:var(--game-color-display-face-light)]',
      lobby: '[--gui-display-face:var(--game-color-display-face-lobby)]',
      meter: '[--gui-display-face:var(--game-color-display-face-meter)]',
      'meter-light':
        '[--gui-display-face:var(--game-color-display-face-meter-light)]',
      soft: '[--gui-display-face:var(--game-color-display-face-soft)]',
      tab: '[--gui-display-face:var(--game-color-display-face-tab)]'
    }
  }
});
