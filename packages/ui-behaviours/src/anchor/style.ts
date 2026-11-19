/**
 * Translates a placement into the custom properties `anchor.css` positions an element with (odinlite
 * `hudLayout/placementStyle.ts`, T-407). Nothing is measured: percentages and `anchor()` resolve during layout, in the
 * elements' own coordinate space, so the result composes with a CSS `zoom` on the layer.
 *
 * Both insets of each axis are emitted from the same target site, which collapses the inset-modified containing
 * block to that point; `justify-self` and `align-self` then choose which site of the element lands on it.
 */

import {
  anchorSiteFractions,
  type Placement,
  type SiteFraction
} from './model.ts';

/** The custom properties a placement is written as. */
export type AnchorStyle = {
  readonly '--anchor-align': string;
  readonly '--anchor-inset-bottom': string;
  readonly '--anchor-inset-left': string;
  readonly '--anchor-inset-right': string;
  readonly '--anchor-inset-top': string;
  readonly '--anchor-justify': string;
};

// spec: docs/specs/ui/behaviours.md#anchoring-to-other-elements
/** The dashed ident other elements anchor to this one by: `--anchor-<id>`, unsafe characters replaced. */
export const anchorNameOf = (id: string): string =>
  `--anchor-${id.replaceAll(/[^\w-]/g, '-')}`;

/** The `anchor()` side keyword per fraction, per axis. */
const anchorSides: Readonly<
  Record<'x' | 'y', Readonly<Record<SiteFraction, string>>>
> = {
  x: { 0: 'left', 0.5: 'center', 1: 'right' },
  y: { 0: 'top', 0.5: 'center', 1: 'bottom' }
};

/** `justify-self` per fraction: physical keywords, so a right-to-left locale does not mirror a chosen placement. */
const justifyKeywords: Readonly<Record<SiteFraction, string>> = {
  0: 'left',
  0.5: 'center',
  1: 'right'
};

/** `align-self` per fraction. */
const alignKeywords: Readonly<Record<SiteFraction, string>> = {
  0: 'start',
  0.5: 'center',
  1: 'end'
};

/** One inset side. */
type Side = 'bottom' | 'left' | 'right' | 'top';

/** Builds one inset, measured from the containing-block edge it names. */
const insetOf = (
  placement: Placement,
  side: Side,
  fraction: SiteFraction,
  offset: number
): string => {
  const fromStart = side === 'left' || side === 'top';
  const sign = offset < 0 ? '-' : '+';
  const distance = `${String(Math.abs(offset))}px`;

  if (placement.target.kind === 'element') {
    const axis = side === 'left' || side === 'right' ? 'x' : 'y';
    // The fallback keeps the element at the layer's top-left if its anchor is momentarily absent.
    const fallback = fromStart ? '0px' : '100%';

    return `calc(anchor(${anchorNameOf(placement.target.id)} ${anchorSides[axis][fraction]}, ${fallback}) ${sign} ${distance})`;
  }

  // The layer is the containing block, so its sites are plain percentages.
  const percentage = (fromStart ? fraction : 1 - fraction) * 100;

  return `calc(${String(percentage)}% ${sign} ${distance})`;
};

// spec: docs/specs/ui/behaviours.md#output-attributes-and-custom-properties
/** The custom properties that position an element at a placement. */
export const placementStyle = (placement: Placement): AnchorStyle => {
  const [targetX, targetY] = anchorSiteFractions[placement.targetSite];
  const [selfX, selfY] = anchorSiteFractions[placement.selfSite];
  const [offsetX, offsetY] = placement.offset;

  return {
    '--anchor-align': alignKeywords[selfY],
    '--anchor-inset-bottom': insetOf(placement, 'bottom', targetY, -offsetY),
    '--anchor-inset-left': insetOf(placement, 'left', targetX, offsetX),
    '--anchor-inset-right': insetOf(placement, 'right', targetX, -offsetX),
    '--anchor-inset-top': insetOf(placement, 'top', targetY, offsetY),
    '--anchor-justify': justifyKeywords[selfX]
  };
};

/** The attributes of an anchored element: the marker `anchor.css` selects, and its style. */
export type AnchorAttrs = {
  readonly 'data-anchored': '';
  readonly style: AnchorStyle & { readonly '--anchor-name'?: string };
};

// spec: docs/specs/ui/behaviours.md#output-attributes-and-custom-properties
/**
 * The attributes that anchor an element at a placement, to spread on it. Pass `id` when other elements may anchor
 * to this one; it adds `--anchor-name`.
 */
export const anchorAttrs = (
  placement: Placement,
  id?: string
): AnchorAttrs => ({
  'data-anchored': '',
  style:
    id === undefined
      ? placementStyle(placement)
      : { ...placementStyle(placement), '--anchor-name': anchorNameOf(id) }
});
