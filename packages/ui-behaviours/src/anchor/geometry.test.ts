// spec: docs/specs/ui/behaviours.md#sites-and-placements
import { describe, expect, test } from 'bun:test';

import {
  offsetMagnitude,
  placedTopLeft,
  rectGap,
  residualOffset,
  sitePoint,
  topAnchoredPlacement
} from './geometry.ts';
import {
  anchorSiteFractions,
  anchorSites,
  isAnchorSite,
  layerTarget,
  type Placement,
  type Rect
} from './model.ts';

const box: Rect = { height: 50, width: 200, x: 100, y: 40 };

/** The expected point of every site of `box`. */
const expectedPoints = {
  bottom: { x: 200, y: 90 },
  'bottom-left': { x: 100, y: 90 },
  'bottom-right': { x: 300, y: 90 },
  center: { x: 200, y: 65 },
  left: { x: 100, y: 65 },
  right: { x: 300, y: 65 },
  top: { x: 200, y: 40 },
  'top-left': { x: 100, y: 40 },
  'top-right': { x: 300, y: 40 }
} as const;

describe('anchor sites', () => {
  test('nine sites, each with fractions of 0, 0.5 or 1 per axis, all distinct', () => {
    expect(anchorSites).toHaveLength(9);
    const pairs = new Set(
      anchorSites.map((site) => anchorSiteFractions[site].join(','))
    );
    expect(pairs.size).toBe(9);
    for (const site of anchorSites) {
      for (const fraction of anchorSiteFractions[site]) {
        expect([0, 0.5, 1]).toContain(fraction);
      }
    }
  });

  test('isAnchorSite accepts the nine names and nothing else', () => {
    for (const site of anchorSites) {
      expect(isAnchorSite(site)).toBe(true);
    }
    expect(isAnchorSite('middle')).toBe(false);
    expect(isAnchorSite(3)).toBe(false);
  });

  test.each(anchorSites)('sitePoint(%s) is that site of the box', (site) => {
    expect(sitePoint(box, site)).toEqual(expectedPoints[site]);
  });
});

describe('residual offsets and placed positions', () => {
  const target: Rect = { height: 300, width: 400, x: 0, y: 0 };
  const self: Rect = { height: 30, width: 60, x: 37, y: 211 };

  test('placedTopLeft inverts residualOffset for every pair of sites', () => {
    for (const targetSite of anchorSites) {
      for (const selfSite of anchorSites) {
        const offset = residualOffset({
          selfRect: self,
          selfSite,
          targetRect: target,
          targetSite
        });
        const placed = placedTopLeft({
          offset,
          selfSite,
          selfSize: [60, 30],
          targetRect: target,
          targetSite
        });
        expect(placed).toEqual({ x: 37, y: 211 });
      }
    }
  });

  test('residual offsets are whole units', () => {
    const offset = residualOffset({
      selfRect: { height: 10, width: 10, x: 1.4, y: 2.6 },
      selfSite: 'top-left',
      targetRect: target,
      targetSite: 'top-left'
    });
    expect(offset).toEqual([1, 3]);
  });

  test('a box sitting exactly on a site leaves a zero residual for that site', () => {
    const corner: Rect = { height: 30, width: 60, x: 340, y: 270 };
    expect(
      residualOffset({
        selfRect: corner,
        selfSite: 'bottom-right',
        targetRect: target,
        targetSite: 'bottom-right'
      })
    ).toEqual([0, 0]);
  });
});

describe('rectGap and offsetMagnitude', () => {
  const a: Rect = { height: 10, width: 10, x: 0, y: 0 };

  test('overlapping boxes have no gap', () => {
    expect(rectGap(a, { height: 10, width: 10, x: 5, y: 5 })).toBe(0);
  });

  test('touching boxes have no gap', () => {
    expect(rectGap(a, { height: 10, width: 10, x: 10, y: 0 })).toBe(0);
  });

  test('the gap is edge to edge, diagonal when apart on both axes', () => {
    expect(rectGap(a, { height: 10, width: 10, x: 20, y: 0 })).toBe(10);
    expect(rectGap(a, { height: 10, width: 10, x: 13, y: 14 })).toBe(5);
  });

  test('offsetMagnitude is the Euclidean length', () => {
    expect(offsetMagnitude([3, -4])).toBe(5);
  });
});

describe('topAnchoredPlacement', () => {
  /** A placement on the layer's bottom site with the given self site. */
  const base = (selfSite: Placement['selfSite']): Placement => ({
    offset: [5, -20],
    selfSite,
    target: layerTarget,
    targetSite: 'bottom'
  });

  test.each(anchorSites)(
    're-expressing a %s placement from the top keeps the element still',
    (site) => {
      const placement = base(site);
      const moved = topAnchoredPlacement(placement, 80);
      const layer: Rect = { height: 600, width: 800, x: 0, y: 0 };
      const before = placedTopLeft({
        ...placement,
        selfSize: [120, 80],
        targetRect: layer
      });
      const after = placedTopLeft({
        ...moved,
        selfSize: [120, 80],
        targetRect: layer
      });
      expect(after).toEqual(before);
      expect(anchorSiteFractions[moved.selfSite][1]).toBe(0);
      expect(anchorSiteFractions[moved.selfSite][0]).toBe(
        anchorSiteFractions[site][0]
      );
    }
  );

  test('it is idempotent and leaves a top placement alone', () => {
    const once = topAnchoredPlacement(base('bottom-right'), 80);
    expect(topAnchoredPlacement(once, 40)).toBe(once);
    const top = base('top-left');
    expect(topAnchoredPlacement(top, 80)).toBe(top);
  });
});
