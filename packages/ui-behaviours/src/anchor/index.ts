// spec: docs/specs/ui/behaviours.md#layout-of-the-package
// The `@botzin/ui-behaviours/anchor` entry: placements, anchor resolution, the anchor tree and the CSS they emit.
// Pure and DOM-free; safe to import on a server.
export {
  clamp,
  clampOffset,
  clampPoint,
  keepReachable,
  reachableStrip,
  type Bounds
} from './clamp.ts';
export {
  offsetMagnitude,
  placedTopLeft,
  rectGap,
  residualOffset,
  sitePoint,
  topAnchoredPlacement,
  type PlacedInput,
  type SitePairing
} from './geometry.ts';
export {
  idleTracker,
  stepTracker,
  type CandidateTracker
} from './hysteresis.ts';
export {
  anchorSiteFractions,
  anchorSites,
  isAnchorSite,
  isSamePairing,
  layerTarget,
  type AnchorSite,
  type AnchorTarget,
  type Offset,
  type Placement,
  type Point,
  type Rect,
  type SiteFraction
} from './model.ts';
export {
  elementPairings,
  findPairing,
  sitePairsFor,
  type DockAlignment,
  type DockSide,
  type ElementPairing,
  type OverlayCorner,
  type PairingKey,
  type SitePair
} from './pairings.ts';
export { reifyChildren, type MeasuredRects, type ReifyInput } from './reify.ts';
export {
  resolveAnchor,
  resolveDefaults,
  type AnchorCandidate,
  type AnchorResolution,
  type ResolveAnchorInput
} from './resolve.ts';
export {
  anchorAttrs,
  anchorNameOf,
  placementStyle,
  type AnchorAttrs,
  type AnchorStyle
} from './style.ts';
export {
  childIdsOf,
  descendantIdsOf,
  isAcyclicTarget,
  parentIdOf,
  topologicalOrder,
  type PlacedRecord
} from './tree.ts';
