// spec: docs/specs/ui/hud.md#powerbar
// PowerBar: the bottom bar's second section (`bottom.png` 106..446 x 18..71, T-409): the charge meter
// (`GuiChargeProgressCtrl(Charge)`, `playGui.gui:187-188`, 116,560 320x28) on its striped display with the tick rows,
// and the scale 0 to 100 above it, live text where the original bakes it into the bitmap. Paint comes from the
// synthetic tokens of its group (`synthetic.css`).
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** The element's classes. */
export const powerBarRecipe = cva({
  base: 'relative box-border shrink-0 overflow-hidden select-none',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The classes of each part. */
export const powerBarParts = {
  bar: 'absolute [--gui-bar-bg:var(--game-power-bar-bg)] [--gui-bar-bevel:var(--game-power-bar-bevel)]',
  display:
    'absolute [--gui-display-face:var(--game-color-display-face-meter)] [--gui-display-shadow:var(--game-power-bar-display-shadow)]',
  divider: 'absolute bg-(--game-power-bar-rule)',
  /** The charge's window inside the meter: `fill` of the design system's map (116,560 320x28), less the meter's 116,556. */
  fill: 'inset-auto top-4 left-0 h-28 w-320',
  /**
   * The meter inside the display's three edge rings (113..439 x 553..592 less 3 units a side: 116..436 x 556..589,
   * `bottom.png` rows 6..8 and 44..46 are the rings, T-415 fix), so the rings stay visible around it.
   */
  gauge: 'absolute inset-3',
  scale: 'absolute whitespace-nowrap text-game-power-bar-scale-fg'
} as const;
