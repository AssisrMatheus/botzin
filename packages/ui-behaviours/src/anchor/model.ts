/**
 * The anchoring vocabulary: the nine sites of a box, the fractions they stand for, and a placement. Committed facts
 * only; nothing here measures (odinlite `hudLayout/layout.ts`, T-407).
 */

// spec: docs/specs/ui/behaviours.md#sites-and-placements
/** Every site of a box a placement may attach to: four corners, four edge midpoints and the centre. */
export const anchorSites = [
  'top-left',
  'top',
  'top-right',
  'left',
  'center',
  'right',
  'bottom-left',
  'bottom',
  'bottom-right'
] as const;

/** One of the nine sites of a box. */
export type AnchorSite = (typeof anchorSites)[number];

/** A normalized position along one axis of a box: its start, middle or end. */
export type SiteFraction = 0 | 0.5 | 1;

// spec: docs/specs/ui/behaviours.md#sites-and-placements
/**
 * The x and y fractions of a box for each site. Every piece of anchor arithmetic and the emitted CSS read this one
 * table, so the model and the rendered geometry cannot disagree.
 */
export const anchorSiteFractions: Readonly<
  Record<AnchorSite, readonly [SiteFraction, SiteFraction]>
> = {
  bottom: [0.5, 1],
  'bottom-left': [0, 1],
  'bottom-right': [1, 1],
  center: [0.5, 0.5],
  left: [0, 0.5],
  right: [1, 0.5],
  top: [0.5, 0],
  'top-left': [0, 0],
  'top-right': [1, 0]
};

/** Narrows an untrusted string to an anchor site. */
export const isAnchorSite = (value: unknown): value is AnchorSite =>
  typeof value === 'string' &&
  (anchorSites as readonly string[]).includes(value);

/** What a placement is measured against: the anchor layer itself (the window), or another element by id. */
export type AnchorTarget =
  | { readonly id: string; readonly kind: 'element' }
  | { readonly kind: 'layer' };

/** A two-dimensional offset or delta, `[x, y]`, in the anchor layer's own units. */
export type Offset = readonly [number, number];

// spec: docs/specs/ui/behaviours.md#sites-and-placements
/** Where an element sits: which site of which target, which of its own sites lands there, and a residual offset. */
export type Placement = {
  /** Residual delta from the paired sites, integral, in the anchor layer's units. */
  readonly offset: Offset;
  /** The site of the element itself that attaches to the target site. */
  readonly selfSite: AnchorSite;
  /** The box this placement is measured against. */
  readonly target: AnchorTarget;
  /** The site of the target the element attaches to. */
  readonly targetSite: AnchorSite;
};

/** A point in the anchor layer's own units. */
export type Point = { readonly x: number; readonly y: number };

/** An axis-aligned box in the anchor layer's local coordinates and units. */
export type Rect = {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
};

/** The layer target, shared so callers need not build one. */
export const layerTarget: AnchorTarget = { kind: 'layer' };

/** Reports whether two placements name the same target and the same site pairing (offsets aside). */
export const isSamePairing = (left: Placement, right: Placement): boolean =>
  left.selfSite === right.selfSite &&
  left.targetSite === right.targetSite &&
  left.target.kind === right.target.kind &&
  (left.target.kind !== 'element' ||
    right.target.kind !== 'element' ||
    left.target.id === right.target.id);
