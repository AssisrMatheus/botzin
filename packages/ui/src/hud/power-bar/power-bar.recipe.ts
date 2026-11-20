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
  bar: 'absolute [--gui-bar-bg:var(--game-power-bar-bg)]',
  display:
    'absolute [--gui-display-face:var(--game-color-display-face-meter)] [--gui-display-shadow:var(--game-power-bar-display-shadow)]',
  divider: 'absolute bg-(--game-power-bar-rule)',
  /** The charge's window inside the display: `fill` of the design system's map (116,560 320x28), less the display's 113,553. */
  fill: 'inset-auto top-7 left-3 h-28 w-320',
  gauge: 'h-full w-full',
  scale: 'absolute whitespace-nowrap text-game-power-bar-scale-fg'
} as const;
