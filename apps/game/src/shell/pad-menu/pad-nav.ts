// spec: docs/specs/ui/gamepad.md#spatial-navigation
// The pure spatial navigation rule of the menus (design `work/mobile-touch/gamepad-design.md` section 4, after CSS
// Spatial Navigation's distance function): a candidate must lie ahead of the focused control inside a 63 degree cone,
// and the lowest `main + 3 x ortho - 8 x align` wins. The rects come in one flat typed array, so a step allocates
// nothing; the DOM side (`pad-focus.ts`) measures them only on a navigation press.

/** A navigation direction, in the standard mapping's D-pad order (buttons 12 to 15). */
export type NavDirection = 0 | 1 | 2 | 3;

/** Up, down, left and right (the D-pad's button order). */
export const NAV_UP = 0 as const;
/** Down. */
export const NAV_DOWN = 1 as const;
/** Left. */
export const NAV_LEFT = 2 as const;
/** Right. */
export const NAV_RIGHT = 3 as const;

/** How much the cross-axis gap weighs against the gap along the move. */
const ORTHO_WEIGHT = 3;
/** How much the cross-axis overlap (0 to 1) pulls a candidate in. */
const ALIGN_WEIGHT = 8;
/** The cone: the cross-axis gap may be at most this many times the centre distance along the move. */
const CONE = 2;
/** A candidate's centre must be this far ahead of the origin's (CSS pixels). */
const AHEAD = 1;

/**
 * The gap between two intervals, 0 when they overlap.
 * @param a0 the first interval's start
 * @param a1 the first interval's end
 * @param b0 the second interval's start
 * @param b1 the second interval's end
 * @returns the gap length
 */
const gap = (a0: number, a1: number, b0: number, b1: number): number =>
  Math.max(0, Math.max(a0, b0) - Math.min(a1, b1));

/**
 * The overlap of two intervals, 0 when they do not touch.
 * @param a0 the first interval's start
 * @param a1 the first interval's end
 * @param b0 the second interval's start
 * @param b1 the second interval's end
 * @returns the overlap length
 */
const overlap = (a0: number, a1: number, b0: number, b1: number): number =>
  Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/**
 * Picks the control a move lands on.
 * @param rects four numbers per control, `left, top, right, bottom`, in DOM order
 * @param count how many controls `rects` holds
 * @param origin the index of the focused control
 * @param direction where to move
 * @returns the index of the control to focus, or -1 when nothing lies that way (focus stays; no wrap)
 */
export function pickFocus(
  rects: Float32Array,
  count: number,
  origin: number,
  direction: NavDirection
): number {
  if (origin < 0 || origin >= count) return -1;
  const vertical = direction === NAV_UP || direction === NAV_DOWN;
  const sign = direction === NAV_DOWN || direction === NAV_RIGHT ? 1 : -1;
  // Main axis: x for left and right, y for up and down; cross axis the other one.
  const main0 = vertical ? 1 : 0;
  const cross0 = vertical ? 0 : 1;
  const o = origin * 4;
  const oMain0 = rects[o + main0] ?? 0;
  const oMain1 = rects[o + main0 + 2] ?? 0;
  const oCross0 = rects[o + cross0] ?? 0;
  const oCross1 = rects[o + cross0 + 2] ?? 0;
  const oMainC = (oMain0 + oMain1) / 2;
  const oCrossC = (oCross0 + oCross1) / 2;
  let best = -1;
  let bestScore = Infinity;
  let bestDistance = Infinity;
  for (let index = 0; index < count; index += 1) {
    if (index === origin) continue;
    const c = index * 4;
    const cMain0 = rects[c + main0] ?? 0;
    const cMain1 = rects[c + main0 + 2] ?? 0;
    const cCross0 = rects[c + cross0] ?? 0;
    const cCross1 = rects[c + cross0 + 2] ?? 0;
    const ahead = sign * ((cMain0 + cMain1) / 2 - oMainC);
    if (ahead <= AHEAD) continue;
    const ortho = gap(oCross0, oCross1, cCross0, cCross1);
    if (ortho > CONE * ahead) continue;
    const main = Math.max(0, sign > 0 ? cMain0 - oMain1 : oMain0 - cMain1);
    const span = Math.min(oCross1 - oCross0, cCross1 - cCross0);
    const align =
      span > 0 ? overlap(oCross0, oCross1, cCross0, cCross1) / span : 0;
    const score = main + ORTHO_WEIGHT * ortho - ALIGN_WEIGHT * align;
    const crossC = (cCross0 + cCross1) / 2 - oCrossC;
    const distance = ahead * ahead + crossC * crossC;
    // Ties go to the nearer centre, then to DOM order (the earlier index already holds the slot).
    if (score < bestScore || (score === bestScore && distance < bestDistance)) {
      best = index;
      bestScore = score;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * The candidate nearest the top-left corner, the first focus of a scope with no stamp and no current focus.
 * @param rects four numbers per control, `left, top, right, bottom`
 * @param count how many controls `rects` holds
 * @returns the index, or -1 when there is none
 */
export function topLeft(rects: Float32Array, count: number): number {
  let best = -1;
  let bestTop = Infinity;
  let bestLeft = Infinity;
  for (let index = 0; index < count; index += 1) {
    const left = rects[index * 4] ?? 0;
    const top = rects[index * 4 + 1] ?? 0;
    // Rows first: a control counts as higher only when it starts at least a few pixels above.
    if (
      top < bestTop - 4 ||
      (Math.abs(top - bestTop) <= 4 && left < bestLeft)
    ) {
      best = index;
      bestTop = top;
      bestLeft = left;
    }
  }
  return best;
}
