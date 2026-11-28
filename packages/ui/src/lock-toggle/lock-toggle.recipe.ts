// spec: docs/specs/ui/design-system.md#shared-surfaces
// LockToggle: the create-game dialog's password toggle, `GuiBitmapButtonCtrl` with `buttonType = "ToggleButton"` and
// `./menu/common/popup/b03` (creategameDlg.gui:66-82, 37x37). Stock GuiBitmapButtonCtrl::onRender draws `_h` while the
// active control is hovered, `_d` while it is pressed or toggled on (it wins over hover) and `_n` when inactive
// (`_i` is absent, so `mTextureInactive = mTextureNormal`). `b03_h.png` and `b03_d.png` are byte-identical, so hover,
// press and `aria-pressed` share the closed gold lock and everything else draws the open grey lock.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/**
 * The art groups' classes, written out in full so Tailwind's source scan finds them. The state is an enabled button
 * that is hovered, pressed or toggled on (`:enabled:is(:hover,:active,[aria-pressed=true])` on the `group/lock` root).
 */
export const LOCK_ART = {
  /** The closed gold lock: hidden until the state holds. */
  active:
    'hidden group-[:enabled:is(:hover,:active,[aria-pressed=true])]/lock:inline',
  /** The open grey lock: hidden while the state holds. */
  rest: 'group-[:enabled:is(:hover,:active,[aria-pressed=true])]/lock:hidden'
} as const;

/** The button: a bare round box that stretches its art to the control's extent, as the original's bitmap does. */
export const lockToggleRecipe = cva({
  base: 'group/lock relative inline-block size-(--game-size-lock-toggle) shrink-0 rounded-(--game-radius-round) border-0 bg-transparent p-0 outline-none focus-visible:outline-(length:--game-border-width-hairline) focus-visible:outline-solid focus-visible:outline-game-display-rim',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: { ...baseVariants }
});
