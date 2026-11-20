// spec: docs/specs/ui/testing.md#tween-time
// The CSS easing functions the WAAPI model needs: what `@botzin/ui/motion` hands `Element.animate` through anime.js
// (`linear`, `steps(1, end)`, `cubic-bezier(…)` from the owner's table) and the CSS keywords, per CSS Easing Functions
// Level 1 (https://www.w3.org/TR/css-easing-1/).

/** Progress (0 to 1) to eased progress. */
export type Easing = (t: number) => number;

/** The CSS keyword easings as their cubic Bézier control points. */
const KEYWORDS: Readonly<
  Record<string, readonly [number, number, number, number]>
> = {
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
  'ease-out': [0, 0, 0.58, 1]
};

/**
 * The y of a CSS cubic Bézier at an x: x(s) is solved for s by bisection (x is monotonic for x1, x2 in [0, 1]).
 * @param x1 first control point x
 * @param y1 first control point y
 * @param x2 second control point x
 * @param y2 second control point y
 * @returns the easing
 */
const cubicBezierAt =
  (x1: number, y1: number, x2: number, y2: number): Easing =>
  (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    /**
     * One coordinate of the curve at a parameter.
     * @param s the curve parameter
     * @param p1 the first control point's coordinate
     * @param p2 the second control point's coordinate
     * @returns the coordinate
     */
    const at = (s: number, p1: number, p2: number): number =>
      3 * (1 - s) * (1 - s) * s * p1 + 3 * (1 - s) * s * s * p2 + s * s * s;
    let low = 0;
    let high = 1;
    for (let step = 0; step < 60; step += 1) {
      const mid = (low + high) / 2;
      if (at(mid, x1, x2) < t) low = mid;
      else high = mid;
    }
    return at((low + high) / 2, y1, y2);
  };

/**
 * A `steps(n, position)` easing.
 * @param count the number of steps
 * @param position where the jumps sit
 * @returns the easing
 */
const stepsAt = (count: number, position: string): Easing => {
  const start =
    position === 'start' ||
    position === 'jump-start' ||
    position === 'jump-both';
  const jumps =
    position === 'jump-both'
      ? count + 1
      : position === 'jump-none'
        ? count - 1
        : count;
  return (t) => {
    if (t >= 1) return 1;
    const step = Math.floor(t * count) + (start ? 1 : 0);
    return Math.min(Math.max(step / jumps, 0), 1);
  };
};

/**
 * The easing function of a CSS easing string.
 * @param css `linear`, a keyword, `cubic-bezier(…)` or `steps(…)`
 * @returns the easing
 */
export const easingOf = (css: string): Easing => {
  const text = css.trim();
  const keyword = KEYWORDS[text];
  if (keyword !== undefined) return cubicBezierAt(...keyword);
  const bezier = /^cubic-bezier\(([^)]+)\)$/u.exec(text);
  if (bezier !== null) {
    const [x1 = 0, y1 = 0, x2 = 1, y2 = 1] = (bezier[1] ?? '')
      .split(',')
      .map(Number);
    return cubicBezierAt(x1, y1, x2, y2);
  }
  const steps = /^steps\(\s*(\d+)\s*(?:,\s*([\w-]+)\s*)?\)$/u.exec(text);
  if (steps !== null) return stepsAt(Number(steps[1]), steps[2] ?? 'end');
  if (text === 'step-end') return stepsAt(1, 'end');
  if (text === 'step-start') return stepsAt(1, 'start');
  if (text === 'linear') return (t) => Math.min(Math.max(t, 0), 1);
  throw new Error(
    `the WAAPI model does not know the easing ${JSON.stringify(css)}`
  );
};
