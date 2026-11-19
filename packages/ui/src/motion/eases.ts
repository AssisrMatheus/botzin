// spec: docs/specs/ui/components.md#animation
// The easings a tween may use: the original's own (`linear` for timed things, `state` for an instant swap; design
// system `--game-ease-linear` and `--game-ease-state`) and the owner's `--ease-pui-*` table (T-403, verbatim in
// `@botzin/design-system/theme.css`), which Tailwind inlines rather than emitting as variables, so the numbers are
// repeated here and `eases.test.ts` keeps both copies equal.
import { cubicBezier, type EasingFunction } from 'animejs';

/** The owner's curves (Benjamin De Cock's, https://animations.dev/learn/easing-curves), as cubic-bezier points. */
export const PUI_EASES = {
  'in-circ': [0.6, 0.04, 0.98, 0.335],
  'in-cubic': [0.55, 0.055, 0.675, 0.19],
  'in-expo': [0.95, 0.05, 0.795, 0.035],
  'in-out-circ': [0.785, 0.135, 0.15, 0.86],
  'in-out-cubic': [0.645, 0.045, 0.355, 1],
  'in-out-expo': [1, 0, 0, 1],
  'in-out-quad': [0.455, 0.03, 0.515, 0.955],
  'in-out-quart': [0.77, 0, 0.175, 1],
  'in-out-quint': [0.86, 0, 0.07, 1],
  'in-quad': [0.55, 0.085, 0.68, 0.53],
  'in-quart': [0.895, 0.03, 0.685, 0.22],
  'in-quint': [0.755, 0.05, 0.855, 0.06],
  'out-circ': [0.075, 0.82, 0.165, 1],
  'out-cubic': [0.215, 0.61, 0.355, 1],
  'out-expo': [0.19, 1, 0.22, 1],
  'out-quad': [0.25, 0.46, 0.45, 0.94],
  'out-quart': [0.165, 0.84, 0.44, 1],
  'out-quint': [0.23, 1, 0.32, 1]
} as const satisfies Readonly<
  Record<string, readonly [number, number, number, number]>
>;

/** A curve of the owner's table, such as `out-quad`. */
export type PuiEase = keyof typeof PUI_EASES;

/** Any easing a tween may use. */
export type TweenEase = 'linear' | 'state' | PuiEase;

/**
 * The CSS easing of a tween ease: what WAAPI and a `transition-timing-function` take.
 * @param ease the ease name
 * @returns `linear`, `steps(1, end)` or `cubic-bezier(x1, y1, x2, y2)`, written as `theme.css` writes it
 */
export const cssEasing = (ease: TweenEase): string => {
  if (ease === 'linear') return 'linear';
  if (ease === 'state') return 'steps(1, end)';
  return `cubic-bezier(${PUI_EASES[ease].join(', ')})`;
};

/** An instant swap: 0 until the end, then 1, as `steps(1, end)`. */
const stepEnd: EasingFunction = (t) => (t >= 1 ? 1 : 0);

/** A straight line. */
const straight: EasingFunction = (t) => t;

/**
 * The easing function of a tween ease, for anime.js's JavaScript engine and for `valueAt`.
 * @param ease the ease name
 * @returns progress (0 to 1) to eased progress
 */
export const easingFunction = (ease: TweenEase): EasingFunction => {
  if (ease === 'linear') return straight;
  if (ease === 'state') return stepEnd;
  const [x1, y1, x2, y2] = PUI_EASES[ease];
  return cubicBezier(x1, y1, x2, y2);
};
