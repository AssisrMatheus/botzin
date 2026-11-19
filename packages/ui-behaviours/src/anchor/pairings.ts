/**
 * The twelve ways one element is anchored to another, defined once (odinlite `hudLayout/windowPairings.ts`, T-407).
 * A drag resolves against this table and any keyboard placement list enumerates from it, so the two cannot offer
 * different arrangements.
 *
 * `selfSite` is the site of the moved element and `targetSite` the site of the element it attaches to; the two
 * points coincide. A pairing is named for where the moved element ends up: `above` puts its bottom edge on the
 * target's top edge.
 */

import { type AnchorSite, anchorSites, type AnchorTarget } from './model.ts';

/** Which pair of edges is flush along the shared edge: left/top (`start`) or right/bottom (`end`). */
export type DockAlignment = 'end' | 'start';

/** Which side of the target the moved element ends up on. */
export type DockSide = 'above' | 'below' | 'left' | 'right';

/** One of the twelve arrangements, with the sites that produce it. */
export type ElementPairing = (
  | {
      readonly alignment: DockAlignment;
      readonly kind: 'side';
      readonly side: DockSide;
    }
  | { readonly corner: OverlayCorner; readonly kind: 'overlay' }
) & {
  readonly key: PairingKey;
  readonly selfSite: AnchorSite;
  readonly targetSite: AnchorSite;
};

/** The four corners an overlay can pair. */
export type OverlayCorner =
  'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

/** Stable identity of one arrangement. */
export type PairingKey =
  `${DockSide}-${DockAlignment}` | `overlay-${OverlayCorner}`;

/** A side dock before its key and kind are added. */
type SideRow = {
  readonly alignment: DockAlignment;
  readonly selfSite: AnchorSite;
  readonly side: DockSide;
  readonly targetSite: AnchorSite;
};

/** The eight side docks, spelled out so a reviewer can check them by eye. */
const sideRows: readonly SideRow[] = [
  // Above: my bottom edge on their top edge.
  {
    alignment: 'start',
    selfSite: 'bottom-left',
    side: 'above',
    targetSite: 'top-left'
  },
  {
    alignment: 'end',
    selfSite: 'bottom-right',
    side: 'above',
    targetSite: 'top-right'
  },
  // Below: my top edge on their bottom edge.
  {
    alignment: 'start',
    selfSite: 'top-left',
    side: 'below',
    targetSite: 'bottom-left'
  },
  {
    alignment: 'end',
    selfSite: 'top-right',
    side: 'below',
    targetSite: 'bottom-right'
  },
  // Left of them: my right edge on their left edge.
  {
    alignment: 'start',
    selfSite: 'top-right',
    side: 'left',
    targetSite: 'top-left'
  },
  {
    alignment: 'end',
    selfSite: 'bottom-right',
    side: 'left',
    targetSite: 'bottom-left'
  },
  // Right of them: my left edge on their right edge.
  {
    alignment: 'start',
    selfSite: 'top-left',
    side: 'right',
    targetSite: 'top-right'
  },
  {
    alignment: 'end',
    selfSite: 'bottom-left',
    side: 'right',
    targetSite: 'bottom-right'
  }
];

/** The four overlay corners. */
const overlayCorners: readonly OverlayCorner[] = [
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right'
];

// spec: docs/specs/ui/behaviours.md#anchoring-to-other-elements
/** Every element-to-element arrangement: sides first (what a player reaches for), then overlays. */
export const elementPairings: readonly ElementPairing[] = [
  ...sideRows.map((row): ElementPairing => ({
    ...row,
    key: `${row.side}-${row.alignment}`,
    kind: 'side'
  })),
  ...overlayCorners.map((corner): ElementPairing => ({
    corner,
    key: `overlay-${corner}`,
    kind: 'overlay',
    selfSite: corner,
    targetSite: corner
  }))
];

/** A `[targetSite, selfSite]` pair, target first. */
export type SitePair = readonly [targetSite: AnchorSite, selfSite: AnchorSite];

/** The nine corresponding pairs offered for the layer. */
const layerPairs: readonly SitePair[] = anchorSites.map((site): SitePair => [
  site,
  site
]);

/** The twelve pairs offered for another element. */
const elementPairs: readonly SitePair[] = elementPairings.map(
  (pairing): SitePair => [pairing.targetSite, pairing.selfSite]
);

// spec: docs/specs/ui/behaviours.md#anchor-resolution
/** The site pairs offered for a target: the layer's nine corresponding sites, or the twelve element arrangements. */
export const sitePairsFor = (target: AnchorTarget): readonly SitePair[] =>
  target.kind === 'layer' ? layerPairs : elementPairs;

/** Finds the arrangement two sites stand for, or null when they are not one of the twelve. */
export const findPairing = (sites: {
  readonly selfSite: AnchorSite;
  readonly targetSite: AnchorSite;
}): ElementPairing | null =>
  elementPairings.find(
    (pairing) =>
      pairing.selfSite === sites.selfSite &&
      pairing.targetSite === sites.targetSite
  ) ?? null;
