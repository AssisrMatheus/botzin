/**
 * Chooses the anchor a dragged element commits to (odinlite `hudLayout/resolveAnchor.ts`, T-407). Not a snap radius:
 * the best anchor is the one that leaves the smallest residual offset. Every candidate is arithmetic over
 * rectangles, so nesting costs nothing: another element's sites are more candidates.
 */

import { offsetMagnitude, rectGap, residualOffset } from './geometry.ts';
import {
  type AnchorTarget,
  isSamePairing,
  type Placement,
  type Rect
} from './model.ts';
import { sitePairsFor } from './pairings.ts';

/** One target box, with the identity a placement would record for it. */
export type AnchorCandidate = {
  readonly rect: Rect;
  readonly target: AnchorTarget;
};

/** A resolved placement and the residual it leaves (0 once snapped). */
export type AnchorResolution = {
  readonly placement: Placement;
  readonly score: number;
};

// spec: docs/specs/ui/behaviours.md#anchor-resolution
/** Default thresholds, in the anchor layer's units, copied from odinlite's HUD windows. */
export const resolveDefaults = {
  /** How close a drag must come to another element's box before that element is a candidate at all. */
  dockThreshold: 15,
  /** How many consecutive moves a challenger must win before it replaces the previewed candidate. */
  holdMoves: 3,
  /** A challenger must leave less than this fraction of the incumbent's residual to take over. */
  incumbentAdvantage: 0.8,
  /** Residual length under which the offset is zeroed flush. */
  snapThreshold: 12
} as const;

/** Everything {@link resolveAnchor} needs, all of it already in the anchor layer's units. */
export type ResolveAnchorInput = {
  /** False while the user suppresses snapping (Alt or Option held). */
  readonly allowSnap: boolean;
  /** The halo around another element's box inside which it becomes a candidate; the layer is never gated. */
  readonly dockThreshold?: number;
  /** The dragged element's free rectangle. */
  readonly draggedRect: Rect;
  /** The placement in force before this move, defended by hysteresis. */
  readonly incumbent?: Placement;
  /** Fraction of the incumbent's residual a challenger must beat. */
  readonly incumbentAdvantage?: number;
  /** Residual length under which the offset is zeroed. */
  readonly snapThreshold?: number;
  /** The layer and every eligible element, the dragged element's descendants already removed. */
  readonly targets: readonly AnchorCandidate[];
};

// spec: docs/specs/ui/behaviours.md#anchor-resolution
/**
 * Selects the placement leaving the smallest residual, keeps the incumbent unless a challenger beats it by the
 * margin, then snaps the offset to zero when the residual is negligible. Returns null when there is no target.
 */
export const resolveAnchor = ({
  allowSnap,
  dockThreshold = resolveDefaults.dockThreshold,
  draggedRect,
  incumbent,
  incumbentAdvantage = resolveDefaults.incumbentAdvantage,
  snapThreshold = resolveDefaults.snapThreshold,
  targets
}: ResolveAnchorInput): AnchorResolution | null => {
  let best: AnchorResolution | null = null;
  let defended: AnchorResolution | null = null;

  for (const candidate of targets) {
    // Attaching to another element makes it a parent the user cannot see, so it must be deliberate: the drag has to
    // come within the halo of its box. The layer stays the ungated fallback.
    if (
      candidate.target.kind !== 'layer' &&
      rectGap(draggedRect, candidate.rect) > dockThreshold
    ) {
      continue;
    }

    for (const [targetSite, selfSite] of sitePairsFor(candidate.target)) {
      const offset = residualOffset({
        selfRect: draggedRect,
        selfSite,
        targetRect: candidate.rect,
        targetSite
      });
      const resolution: AnchorResolution = {
        placement: { offset, selfSite, target: candidate.target, targetSite },
        score: offsetMagnitude(offset)
      };

      if (best === null || resolution.score < best.score) {
        best = resolution;
      }

      if (
        incumbent !== undefined &&
        isSamePairing(resolution.placement, incumbent)
      ) {
        defended = resolution;
      }
    }
  }

  if (best === null) {
    return null;
  }

  // Nearest-wins alone strobes along the midline between two candidates.
  const winner =
    defended !== null && best.score > defended.score * incumbentAdvantage
      ? defended
      : best;

  return allowSnap && winner.score <= snapThreshold
    ? { placement: { ...winner.placement, offset: [0, 0] }, score: 0 }
    : winner;
};
