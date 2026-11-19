/**
 * Pure anchor arithmetic shared by drag resolution, reification and the emitted CSS (odinlite `hudLayout/geometry.ts`,
 * T-407). Every rectangle is in the anchor layer's local coordinates and units; the conversion out of screen space
 * happens once, at the pointer boundary (`../drag/delta.ts`).
 */

import {
  type AnchorSite,
  anchorSiteFractions,
  type Offset,
  type Placement,
  type Point,
  type Rect
} from './model.ts';

// spec: docs/specs/ui/behaviours.md#sites-and-placements
/** The absolute point of one site on a box. */
export const sitePoint = (rect: Rect, site: AnchorSite): Point => {
  const [fractionX, fractionY] = anchorSiteFractions[site];

  return {
    x: rect.x + fractionX * rect.width,
    y: rect.y + fractionY * rect.height
  };
};

/** The input of {@link residualOffset}: two boxes and the sites paired between them. */
export type SitePairing = {
  readonly selfRect: Rect;
  readonly selfSite: AnchorSite;
  readonly targetRect: Rect;
  readonly targetSite: AnchorSite;
};

// spec: docs/specs/ui/behaviours.md#anchor-resolution
/**
 * The residual offset that reproduces `selfRect` exactly when its `selfSite` is attached to `targetSite` on
 * `targetRect`. Rounded to whole units, so repeated drag-and-commit cycles accumulate no float drift.
 */
export const residualOffset = ({
  selfRect,
  selfSite,
  targetRect,
  targetSite
}: SitePairing): Offset => {
  const self = sitePoint(selfRect, selfSite);
  const target = sitePoint(targetRect, targetSite);

  return [Math.round(self.x - target.x), Math.round(self.y - target.y)];
};

/** The input of {@link placedTopLeft}: a placement's sites and offset, the element's size and the target's box. */
export type PlacedInput = {
  readonly offset: Offset;
  readonly selfSite: AnchorSite;
  readonly selfSize: Offset;
  readonly targetRect: Rect;
  readonly targetSite: AnchorSite;
};

// spec: docs/specs/ui/behaviours.md#sites-and-placements
/**
 * The top-left corner an element lands on for a placement: the inverse of {@link residualOffset}, and the arithmetic
 * the browser performs from the emitted CSS, so code and tests can ask where something is without a layout pass.
 */
export const placedTopLeft = ({
  offset,
  selfSite,
  selfSize,
  targetRect,
  targetSite
}: PlacedInput): Point => {
  const target = sitePoint(targetRect, targetSite);
  const [selfFractionX, selfFractionY] = anchorSiteFractions[selfSite];

  return {
    x: target.x + offset[0] - selfFractionX * selfSize[0],
    y: target.y + offset[1] - selfFractionY * selfSize[1]
  };
};

/** The gap between two spans on one axis, zero when they overlap. */
const axisGap = (
  start: number,
  size: number,
  otherStart: number,
  otherSize: number
): number =>
  Math.max(otherStart - (start + size), start - (otherStart + otherSize), 0);

// spec: docs/specs/ui/behaviours.md#anchor-resolution
/**
 * The shortest distance between the edges of two boxes, zero when they overlap: how close two elements are, which is
 * not how well one corner pairs with another.
 */
export const rectGap = (left: Rect, right: Rect): number =>
  Math.hypot(
    axisGap(left.x, left.width, right.x, right.width),
    axisGap(left.y, left.height, right.y, right.height)
  );

/** The Euclidean length of an offset, which ranks candidate pairings. */
export const offsetMagnitude = (offset: Offset): number =>
  Math.hypot(offset[0], offset[1]);

/** The top site for each horizontal fraction. */
const topSites: Readonly<Record<number, AnchorSite>> = {
  0: 'top-left',
  0.5: 'top',
  1: 'top-right'
};

// spec: docs/specs/ui/behaviours.md#resize-and-collapse
/**
 * Re-expresses a placement from the element's top site without moving it, so a later height change (a collapse)
 * grows and shrinks the element downwards instead of moving its handle. `height` is the height before the change.
 * The horizontal pairing and the target are kept; a placement already anchored from a top site comes back as it was.
 */
export const topAnchoredPlacement = (
  placement: Placement,
  height: number
): Placement => {
  const [fractionX, fractionY] = anchorSiteFractions[placement.selfSite];

  if (fractionY === 0) {
    return placement;
  }

  return {
    ...placement,
    // The inverse of the `- selfFractionY * height` term of placedTopLeft.
    offset: [
      placement.offset[0],
      Math.round(placement.offset[1] - fractionY * height)
    ],
    selfSite: topSites[fractionX] ?? 'top-left'
  };
};
