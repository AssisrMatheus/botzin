// spec: docs/specs/ui/behaviours.md#layout-of-the-package
// The `@botzin/ui-behaviours/anchor` entry: placements, anchor resolution, the anchor tree and the CSS they emit.
// Pure and DOM-free; safe to import on a server.
export {
  clamp,
  clampOffset,
  clampPoint,
  keepReachable,
  reachableStrip
} from './clamp.ts';
export type { Bounds } from './clamp.ts';
export {
  offsetMagnitude,
  placedTopLeft,
  rectGap,
  residualOffset,
  sitePoint,
  topAnchoredPlacement
} from './geometry.ts';
export type { PlacedInput, SitePairing } from './geometry.ts';
export { idleTracker, stepTracker } from './hysteresis.ts';
export type { CandidateTracker } from './hysteresis.ts';
export {
  anchorSiteFractions,
  anchorSites,
  isAnchorSite,
  isSamePairing,
  layerTarget
} from './model.ts';
export type {
  AnchorSite,
  AnchorTarget,
  Offset,
  Placement,
  Point,
  Rect,
  SiteFraction
} from './model.ts';
export { elementPairings, findPairing, sitePairsFor } from './pairings.ts';
export type {
  DockAlignment,
  DockSide,
  ElementPairing,
  OverlayCorner,
  PairingKey,
  SitePair
} from './pairings.ts';
export { reifyChildren } from './reify.ts';
export type { MeasuredRects, ReifyInput } from './reify.ts';
export { resolveAnchor, resolveDefaults } from './resolve.ts';
export type {
  AnchorCandidate,
  AnchorResolution,
  ResolveAnchorInput
} from './resolve.ts';
export { anchorAttrs, anchorNameOf, placementStyle } from './style.ts';
export type { AnchorAttrs, AnchorStyle } from './style.ts';
export {
  childIdsOf,
  descendantIdsOf,
  isAcyclicTarget,
  parentIdOf,
  topologicalOrder
} from './tree.ts';
export type { PlacedRecord } from './tree.ts';
