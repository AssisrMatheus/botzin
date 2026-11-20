// spec: docs/specs/ui/hud.md#roundtimer
// RoundTimer: the top bar's last section (`top.png` 686..799 x 0..39, T-409): the turn clock's notched display, the
// stopwatch icon in the notch, the seconds and the unit. The display is the design system's one inline SVG: its rings
// and glow follow the notch, which `box-shadow` cannot do. Paint comes from the synthetic tokens of its group (`synthetic.css`).
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** The element's classes. */
export const roundTimerRecipe = cva({
  base: 'relative box-border shrink-0 overflow-hidden select-none',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The classes of each part. */
export const roundTimerParts = {
  bar: 'absolute [--gui-bar-bg:var(--game-round-timer-bg)]',
  /**
   * `HYPOTHESIS` (the parity snapshots decide): one ring and the glow stand for the three rings per side of the box
   * displays.
   */
  display:
    'absolute overflow-visible [filter:drop-shadow(0_0_calc(2*var(--game-space-unit))_var(--game-color-display-glow))]',
  icon: 'absolute',
  unit: 'absolute whitespace-nowrap text-game-round-timer-unit-fg',
  value:
    'absolute flex items-center justify-end whitespace-nowrap text-game-round-timer-fg'
} as const;

/**
 * The display's outline in its own 103x33 box: the top-left 21x19 is cut for the stopwatch and the inner corner of the
 * step is rounded by 6 units (`--game-radius-notch`, measured on `top.png` 691..793 x 3..35).
 */
export const ROUND_TIMER_NOTCH_PATH = 'M21 0H103V33H0V19H15A6 6 0 0 0 21 13Z';

/**
 * The clock's text: whole seconds left, rounded up, two digits (`GuiClockHud` `format = "SS"`, `playGui.gui:200`;
 * `HYPOTHESIS` on the rounding up, as the port's earlier Classic HUD).
 * @param milliseconds the time left
 * @returns the text
 */
export const clockText = (milliseconds: number): string =>
  String(Math.max(0, Math.ceil(milliseconds / 1000))).padStart(2, '0');
