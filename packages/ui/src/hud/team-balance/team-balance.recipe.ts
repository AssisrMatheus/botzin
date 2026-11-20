// spec: docs/specs/ui/hud.md#teambalance
// TeamBalance: the top bar's second section (`top.png` 161..317 x 0..39, T-409): the balance gauge, team 1's stripes
// over team 2's, on its display, under its embossed label. Paint comes from the synthetic tokens of its group (`synthetic.css`).
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** The element's classes. */
export const teamBalanceRecipe = cva({
  base: 'relative box-border shrink-0 overflow-hidden select-none',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The classes of each part. */
export const teamBalanceParts = {
  bar: 'absolute [--gui-bar-bg:var(--game-team-balance-bg)] [--gui-bar-bevel:var(--game-team-balance-bevel)]',
  display:
    'absolute [--gui-display-face:var(--game-team-balance-display-bg)] [--gui-display-shadow:var(--game-team-balance-display-shadow)]',
  divider: 'absolute bg-game-team-balance-divider',
  fill: '[--gui-gauge-fill:var(--game-team-balance-fill)]',
  gauge: 'absolute',
  label: 'absolute whitespace-nowrap text-game-team-balance-label-fg',
  track: '[--gui-gauge-track:var(--game-team-balance-track)]'
} as const;
