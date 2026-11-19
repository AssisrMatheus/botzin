/**
 * Where the direct children of a closing element go (odinlite `hudLayout/reifyChildren.ts`, T-407). Native anchor
 * positioning needs the anchor in the DOM, so a child cannot stay attached to an element that is leaving; it is
 * rewritten as a layer-anchored placement. The caller measures; this decides.
 */

import { keepReachable, reachableStrip } from './clamp.ts';
import { placedTopLeft } from './geometry.ts';
import {
  layerTarget,
  type Offset,
  type Placement,
  type Point,
  type Rect
} from './model.ts';
import { childIdsOf, type PlacedRecord } from './tree.ts';

/** Boxes for the elements the caller could measure, in layer units. A closed element is absent, not a zero box. */
export type MeasuredRects = Readonly<Partial<Record<string, Rect>>>;

/** The layer-anchored placement whose top-left lands on a point. */
const layerPlacementAt = (point: Point): Placement => ({
  offset: [Math.round(point.x), Math.round(point.y)],
  selfSite: 'top-left',
  target: layerTarget,
  targetSite: 'top-left'
});

/** The input of {@link reifyChildren}. */
export type ReifyInput = {
  /** The element that is closing. */
  readonly closingId: string;
  /** The layer's own size, in the same units as `measured`. */
  readonly layerSize: Offset;
  /** What the caller measured: the closing element and its children that are on screen. */
  readonly measured: MeasuredRects;
  /** Every placement, open or not. */
  readonly placed: PlacedRecord;
  /** The reachable strip; defaults to {@link reachableStrip}. */
  readonly strip?: number;
};

// spec: docs/specs/ui/behaviours.md#resize-and-collapse
/**
 * Rewrites every direct child of a closing element as a layer-anchored placement. A measured child keeps its exact
 * spot; an unmeasured one is put where its own offset would place it against the closing parent (its size taken as
 * zero), kept reachable. Nothing cascades: closing a parent never closes a child.
 */
export const reifyChildren = ({
  closingId,
  layerSize,
  measured,
  placed,
  strip = reachableStrip
}: ReifyInput): Readonly<Record<string, Placement>> => {
  const parentRect = measured[closingId];
  const reified: Record<string, Placement> = {};

  for (const childId of childIdsOf(placed, closingId)) {
    const entry = placed[childId];

    if (entry === undefined) {
      continue;
    }

    const childRect = measured[childId];

    if (childRect !== undefined) {
      reified[childId] = layerPlacementAt(childRect);
      continue;
    }

    const origin =
      parentRect === undefined
        ? { x: 0, y: 0 }
        : placedTopLeft({
            offset: entry.placement.offset,
            selfSite: entry.placement.selfSite,
            selfSize: [0, 0],
            targetRect: parentRect,
            targetSite: entry.placement.targetSite
          });

    reified[childId] = layerPlacementAt(
      keepReachable(origin, layerSize, strip)
    );
  }

  return reified;
};
