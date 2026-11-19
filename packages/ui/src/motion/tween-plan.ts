// spec: docs/specs/ui/components.md#animation
// The pure half of the tween helper: what a tween does, decided before anything touches the DOM. INV-UI-001: a UI
// tween interpolates between two known states and never extrapolates, so progress and eased progress are clamped and
// every value lies between `from` and `to`. Compositor properties (opacity and the individual transforms) run on the
// Web Animations API, which browsers can run off the main thread; anything else (a CSS custom property that drives a
// transform or a clip) runs on anime.js's JavaScript engine.
import { easingFunction, type TweenEase } from './eases.ts';

/** The properties a browser can animate on the compositor, in anime.js's names. */
export const COMPOSITOR_PROPERTIES = [
  'opacity',
  'rotate',
  'scale',
  'scaleX',
  'scaleY',
  'translateX',
  'translateY'
] as const;

const COMPOSITOR_SET: ReadonlySet<string> = new Set(COMPOSITOR_PROPERTIES);

/**
 * Whether a property animates on the compositor.
 * @param property the anime.js property name, or a CSS custom property (`--name`)
 * @returns true for opacity and the individual transforms
 */
export const isCompositorProperty = (property: string): boolean =>
  COMPOSITOR_SET.has(property);

/** What `tween` will do with a spec. */
export type TweenPlan =
  | {
      readonly engine: 'js' | 'waapi';
      readonly kind: 'animate';
      readonly spec: TweenSpec;
    }
  | { readonly kind: 'set'; readonly value: string };

/** One tween between two known states of one property. */
export type TweenSpec = {
  /** Play back and forth (with `loop`): still only between `from` and `to`. */
  readonly alternate?: boolean;
  /** Length in milliseconds; 0 or less sets `to` at once (the Classic state swap). */
  readonly duration: number;
  /** The easing; `linear` when left out. */
  readonly ease?: TweenEase;
  /** The state it starts from. */
  readonly from: number;
  /** Repeat: `true` for ever, or a count of extra plays. */
  readonly loop?: boolean | number;
  /** An anime.js property (`opacity`, `translateX`) or a CSS custom property (`--gui-gauge-fraction`). */
  readonly property: string;
  /** The state it ends in. */
  readonly to: number;
  /** The unit written after each value (`px`, `%`); none when left out. */
  readonly unit?: string;
};

/**
 * A number in [0, 1]; NaN becomes 0.
 * @param value any number
 * @returns the clamped value
 */
export const clamp01 = (value: number): number =>
  Number.isNaN(value) ? 0 : Math.min(1, Math.max(0, value));

/**
 * A value with its unit, as anime.js and CSS take it.
 * @param value the number
 * @param unit the unit, or undefined for none
 * @returns the CSS value text
 */
export const formatValue = (value: number, unit?: string): string =>
  `${String(value)}${unit ?? ''}`;

/**
 * The value of a tween at a progress, eased and clamped (INV-UI-001: never outside `from`..`to`).
 * @param from the start state
 * @param to the end state
 * @param ease the easing
 * @param progress time progress, 0 to 1 (clamped)
 * @returns the interpolated value
 */
export const valueAt = (
  from: number,
  to: number,
  ease: TweenEase,
  progress: number
): number => {
  const eased = clamp01(easingFunction(ease)(clamp01(progress)));
  return from + (to - from) * eased;
};

/**
 * Decides how to run a tween: set the end state at once when there is nothing to animate, else animate on the engine
 * its property needs.
 * @param spec the tween
 * @returns the plan
 */
export const planTween = (spec: TweenSpec): TweenPlan => {
  const looping = spec.loop !== undefined && spec.loop !== false;
  if (spec.duration <= 0 || (spec.from === spec.to && !looping)) {
    return { kind: 'set', value: formatValue(spec.to, spec.unit) };
  }
  return {
    engine: isCompositorProperty(spec.property) ? 'waapi' : 'js',
    kind: 'animate',
    spec
  };
};
