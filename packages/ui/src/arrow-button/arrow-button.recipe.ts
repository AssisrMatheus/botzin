// spec: docs/specs/ui/design-system.md#shared-surfaces
// ArrowButton: the menus' step arrows, `GuiBitmapButtonCtrl` with `./menu/options/dec` or `inc` (optionsMenuGui.gui:153,
// avatarMenuGui.gui:259, gameLobbyGui.gui:152). Drawn in SVG from `controlFrame` and a triangle; the recipe sets the
// local `--gui-arrow-*` colours per state. Stock GuiBitmapButtonCtrl::onRender picks `_h` on hover and `_d` while
// pressed or toggled on, and `_n` when inactive because no `_i` file exists (`mTextureInactive = mTextureNormal`).
// `dec_h.png` and `dec_d.png` are identical, so hover and press share the active colours.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The button: a bare box that stretches its art to the control's extent, as the original's bitmap does. */
export const arrowButtonRecipe = cva({
  base: 'relative inline-block shrink-0 cursor-default border-0 bg-transparent p-0 outline-none size-(--game-size-control) focus-visible:outline-(length:--game-border-width-hairline) focus-visible:outline-solid focus-visible:outline-game-display-rim [--gui-arrow-corner:var(--game-color-control-corner)] [--gui-arrow-edge:var(--game-color-control-edge)] [--gui-arrow-face:var(--game-color-control-face)] [--gui-arrow-mark:var(--game-color-control-arrow)] [--gui-arrow-ring:var(--game-color-control-ring)] not-data-disabled:hover:[--gui-arrow-corner:var(--game-color-control-corner-active)] not-data-disabled:hover:[--gui-arrow-edge:var(--game-color-control-edge-active)] not-data-disabled:hover:[--gui-arrow-face:var(--game-color-control-face-active)] not-data-disabled:hover:[--gui-arrow-mark:var(--game-color-control-arrow-active)] not-data-disabled:active:[--gui-arrow-corner:var(--game-color-control-corner-active)] not-data-disabled:active:[--gui-arrow-edge:var(--game-color-control-edge-active)] not-data-disabled:active:[--gui-arrow-face:var(--game-color-control-face-active)] not-data-disabled:active:[--gui-arrow-mark:var(--game-color-control-arrow-active)] not-data-disabled:aria-pressed:[--gui-arrow-corner:var(--game-color-control-corner-active)] not-data-disabled:aria-pressed:[--gui-arrow-edge:var(--game-color-control-edge-active)] not-data-disabled:aria-pressed:[--gui-arrow-face:var(--game-color-control-face-active)] not-data-disabled:aria-pressed:[--gui-arrow-mark:var(--game-color-control-arrow-active)]',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: { ...baseVariants }
});
