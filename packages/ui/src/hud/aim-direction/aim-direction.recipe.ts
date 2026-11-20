// spec: docs/specs/ui/hud.md#aimdirection
// AimDirection: the bottom bar's first section (`bottom.png` 0..104 x 18..71, T-409): the bot's angle and direction
// (`GuiAngleHud` axes 0 and 2, `playGui.gui:202-220`) on two displays with their degree rings, icons and embossed
// labels. Paint comes from the synthetic tokens of its group (`synthetic.css`).
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** The element's classes. */
export const aimDirectionRecipe = cva({
  base: 'relative box-border shrink-0 overflow-hidden select-none',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The classes of each part. */
export const aimDirectionParts = {
  bar: 'absolute [--gui-bar-bg:var(--game-aim-bg)] [--gui-bar-bevel:var(--game-aim-bevel)]',
  /** The degree mark: a 4-unit ring, 1-unit stroke (a CSS circle, not text). */
  degree:
    'absolute box-border rounded-(--game-aim-degree-radius) border-(length:--game-border-width-hairline) border-solid border-(--game-aim-degree)',
  display:
    'absolute [--gui-display-face:var(--game-aim-display-bg)] [--gui-display-shadow:var(--game-aim-display-shadow)]',
  divider: 'absolute bg-(--game-aim-rule)',
  icon: 'absolute',
  label: 'absolute whitespace-nowrap text-game-aim-label-fg',
  value:
    'absolute flex items-center justify-end whitespace-pre text-game-aim-fg'
} as const;

/**
 * A value's text: one decimal (`"%4.1f"`, `bin:0x4e2ea0`, constant at 0x7252d8).
 * @param degrees the value in degrees
 * @returns the text
 */
export const degreesText = (degrees: number): string => degrees.toFixed(1);
