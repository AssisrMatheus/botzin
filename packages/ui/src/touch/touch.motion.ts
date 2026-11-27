// spec: docs/specs/ui/touch.md#art-and-motion
// The touch controls' tween timings: the port's own motion, not the original's (it has no touch input). They mirror the
// `--game-touch-duration-*` and `--game-touch-ease` tokens, which CSS reads for the press; a tween needs the numbers.
// Never ease-in, nothing above 300 ms, exits about 20% faster than entrances, no stagger.
import type { TweenEase } from '../motion/eases.ts';

/** The tween timings and the stick's entrance scale. */
export const TOUCH_MOTION = {
  /** `--game-touch-ease`. */
  ease: 'out-quad' as TweenEase,
  /** `--game-touch-duration-fade-in`: FIRE at turn start. */
  fadeInMs: 160,
  /** `--game-touch-duration-fade-out`: FIRE at turn end. */
  fadeOutMs: 130,
  /** `--game-touch-duration-press`: the press scale and opacity (CSS). */
  pressMs: 80,
  /** The stick's scale when it starts to appear under the thumb. */
  stickFromScale: 0.95,
  /** `--game-touch-duration-in`: the stick appears. */
  stickInMs: 120,
  /** `--game-touch-duration-out`: the stick goes. */
  stickOutMs: 100
} as const;

/**
 * Whether the user asked for reduced motion (`prefers-reduced-motion: reduce`): then only opacity tweens. False where the
 * browser cannot say (the server, a test DOM without `matchMedia`).
 * @returns whether to drop the scale tweens
 */
export const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' &&
  matchMedia('(prefers-reduced-motion: reduce)').matches;
