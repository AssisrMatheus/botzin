/**
 * The clamps anchoring still needs (odinlite `hudLayout/reifyChildren.ts` and `layoutStorage.ts`, ui-sdk
 * `direct-manipulation/move.ts` `bounds`, T-407). Anchored placements need no clamping on resize: they are relative
 * by construction. What remains is keeping a fallback position reachable and bounding an untrusted offset.
 */

import { type Offset, type Point } from './model.ts';

/** A box of allowed values: inclusive minimum and maximum per axis. */
export type Bounds = {
  readonly maxX: number;
  readonly maxY: number;
  readonly minX: number;
  readonly minY: number;
};

/** Clamps a number between two bounds. When the bounds cross, the minimum wins. */
export const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

// spec: docs/specs/ui/behaviours.md#edge-clamping
/** Keeps a point inside a box. */
export const clampPoint = (point: Point, bounds: Bounds): Point => ({
  x: clamp(point.x, bounds.minX, bounds.maxX),
  y: clamp(point.y, bounds.minY, bounds.maxY)
});

// spec: docs/specs/ui/behaviours.md#edge-clamping
/** How much of an element must stay inside the layer for its handle to stay reachable, in the layer's units. */
export const reachableStrip = 24;

// spec: docs/specs/ui/behaviours.md#edge-clamping
/**
 * Keeps an element's top-left inside the layer, no closer than `strip` to its far edges, so its handle can always be
 * grabbed again. A layer smaller than the strip pins the point to its origin.
 */
export const keepReachable = (
  topLeft: Point,
  layerSize: Offset,
  strip: number = reachableStrip
): Point =>
  clampPoint(topLeft, {
    maxX: Math.max(layerSize[0] - strip, 0),
    maxY: Math.max(layerSize[1] - strip, 0),
    minX: 0,
    minY: 0
  });

// spec: docs/specs/ui/behaviours.md#edge-clamping
/** Bounds each axis of an untrusted offset to `[-max, max]` and rounds it to whole units. */
export const clampOffset = (offset: Offset, max: number): Offset => [
  Math.round(clamp(offset[0], -max, max)),
  Math.round(clamp(offset[1], -max, max))
];
