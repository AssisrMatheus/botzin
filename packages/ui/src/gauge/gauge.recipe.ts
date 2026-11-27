// spec: docs/specs/ui/design-system.md#shared-surfaces
// Gauge: a track and the fill that covers a fraction of it. `stripes` is the team balance gauge: team-white stripes
// (5 on, 2 off) under team-red ones, each shaded across and darker on its top rows (`top.png` 170..307 x 15..32,
// `equilibrioprogress.png`). `meter` is the power meter: the striped meter face with a tick row on its top and bottom edges (the meter sits inside
// its display's rings), and the charge
// ramp masked to 2-on 1-off stripes (`bottom.png` 113..439 x 24..63, tick rows 27-28 and 59-60, `powerbar.png`).
//
// The fill never stretches its paint: the window translates left by the uncovered fraction and the paint translates
// back, so the ramp and the stripes stay where the track has them, and only `translate` changes (a compositor
// property) when the value does. The fraction is `--gui-gauge-fraction` (0 to 1) on the window.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** The gauge root's classes (ui-sdk Meter). */
export const gaugeRecipe = cva({
  base: 'relative box-border block',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The track's classes (ui-sdk MeterTrack). */
export const gaugeTrackRecipe = cva({
  base: 'relative box-border block h-full w-full overflow-hidden',
  defaultVariants: { pattern: 'stripes', preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    pattern: {
      avatar: 'bg-(image:--game-pattern-avatar-track)',
      cargo: 'bg-(image:--game-pattern-cargo-track)',
      meter:
        'bg-game-display-face-meter [background-image:var(--game-pattern-meter-ticks),var(--game-pattern-meter-ticks),var(--game-pattern-meter-face)] [background-position:0_0,left_0_bottom_0,0_0] [background-repeat:repeat-x,repeat-x,repeat] [background-size:auto_calc(2*var(--game-space-unit)),auto_calc(2*var(--game-space-unit)),auto]',
      stripes:
        'bg-(--gui-gauge-track) [background-image:var(--game-pattern-gauge-top-shade),var(--game-pattern-gauge-shade)] [mask-image:var(--game-mask-gauge-stripes)] [--gui-gauge-track:var(--game-color-team-2)]'
    }
  }
});

/**
 * The fill window's classes (ui-sdk MeterIndicator): it slides; its overflow hides the uncovered part. It defines the
 * stripes' paint, `--gui-gauge-fill`, which the paint inside inherits, so a caller's class on the fill recolours it.
 */
export const gaugeFillRecipe = cva({
  base: 'absolute inset-0 block overflow-hidden translate-x-[calc((var(--gui-gauge-fraction)_-_1)_*_100%)] [--gui-gauge-fill:var(--game-color-team-1)]',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The fill paint's classes: it slides back by the same amount, so its pattern stays put. */
export const gaugeFillPaintRecipe = cva({
  base: 'absolute inset-0 block translate-x-[calc((1_-_var(--gui-gauge-fraction))_*_100%)]',
  defaultVariants: { pattern: 'stripes', preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    pattern: {
      avatar: 'bg-(image:--game-pattern-avatar-fill)',
      cargo:
        'bg-(image:--game-gradient-cargo) [mask-image:var(--game-mask-cargo-cells)]',
      meter:
        'bg-(image:--game-gradient-charge) [mask-image:var(--game-mask-meter-stripes)]',
      stripes:
        'bg-(--gui-gauge-fill) [background-image:var(--game-pattern-gauge-top-shade),var(--game-pattern-gauge-shade)]'
    }
  }
});

/** A gauge's look: the menu profile or HUD instrument that supplies its paint. */
export type GaugePattern = 'avatar' | 'cargo' | 'meter' | 'stripes';

/**
 * The covered fraction of a gauge, clamped to [0, 1]; an empty or inverted range reads as empty.
 * @param value the reading
 * @param min the lowest value
 * @param max the highest value
 * @returns the fraction of the track the fill covers
 */
export const gaugeFraction = (
  value: number,
  min: number,
  max: number
): number => {
  if (!(max > min) || Number.isNaN(value)) return 0;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
};
