// spec: docs/specs/ui/behaviours.md#anchor-resolution
import { describe, expect, test } from 'bun:test';

import { placedTopLeft } from './geometry.ts';
import { idleTracker, stepTracker } from './hysteresis.ts';
import {
  anchorSites,
  layerTarget,
  type Placement,
  type Rect
} from './model.ts';
import { elementPairings, findPairing, sitePairsFor } from './pairings.ts';
import {
  type AnchorCandidate,
  resolveAnchor,
  resolveDefaults
} from './resolve.ts';

const layer: Rect = { height: 600, width: 800, x: 0, y: 0 };
const layerCandidate: AnchorCandidate = { rect: layer, target: layerTarget };
const size = [100, 60] as const;

/** A box of `size` whose `site` sits on the same site of the layer, moved by `nudge`. */
const boxAt = (
  site: (typeof anchorSites)[number],
  nudge: readonly [number, number] = [0, 0]
): Rect => ({
  ...placedTopLeft({
    offset: nudge,
    selfSite: site,
    selfSize: size,
    targetRect: layer,
    targetSite: site
  }),
  height: size[1],
  width: size[0]
});

describe('anchoring to the layer', () => {
  test.each(anchorSites)(
    'a box resting on the layer %s resolves to that site, flush',
    (site) => {
      const resolution = resolveAnchor({
        allowSnap: true,
        draggedRect: boxAt(site, [3, -2]),
        targets: [layerCandidate]
      });
      expect(resolution?.placement).toEqual({
        offset: [0, 0],
        selfSite: site,
        target: layerTarget,
        targetSite: site
      });
      expect(resolution?.score).toBe(0);
    }
  );

  test.each(anchorSites)(
    'with snapping suppressed, %s keeps its residual',
    (site) => {
      const resolution = resolveAnchor({
        allowSnap: false,
        draggedRect: boxAt(site, [3, -2]),
        targets: [layerCandidate]
      });
      expect(resolution?.placement).toEqual({
        offset: [3, -2],
        selfSite: site,
        target: layerTarget,
        targetSite: site
      });
    }
  );

  test('a residual beyond the snap threshold is kept', () => {
    const resolution = resolveAnchor({
      allowSnap: true,
      draggedRect: boxAt('top-left', [40, 30]),
      targets: [layerCandidate]
    });
    expect(resolution?.placement.offset).toEqual([40, 30]);
    expect(resolution?.score).toBe(50);
  });

  test('the snap threshold is inclusive', () => {
    const at = resolveAnchor({
      allowSnap: true,
      draggedRect: boxAt('top-left', [12, 0]),
      targets: [layerCandidate]
    });
    const past = resolveAnchor({
      allowSnap: true,
      draggedRect: boxAt('top-left', [13, 0]),
      targets: [layerCandidate]
    });
    expect(at?.placement.offset).toEqual([0, 0]);
    expect(past?.placement.offset).toEqual([13, 0]);
  });

  test('no target, no resolution', () => {
    expect(
      resolveAnchor({
        allowSnap: true,
        draggedRect: boxAt('center'),
        targets: []
      })
    ).toBeNull();
  });
});

describe('anchoring to another element', () => {
  const other: Rect = { height: 100, width: 200, x: 300, y: 250 };
  const otherCandidate: AnchorCandidate = {
    rect: other,
    target: { id: 'chat', kind: 'element' }
  };

  test('an element inside the dock halo wins with the dock that leaves the least residual', () => {
    // Directly below `other`, left edges aligned, 5 units of gap.
    const dragged: Rect = { height: 60, width: 100, x: 300, y: 355 };
    const resolution = resolveAnchor({
      allowSnap: true,
      draggedRect: dragged,
      targets: [layerCandidate, otherCandidate]
    });
    expect(resolution?.placement).toEqual({
      offset: [0, 0],
      selfSite: 'top-left',
      target: { id: 'chat', kind: 'element' },
      targetSite: 'bottom-left'
    });
  });

  test('an element outside the halo is not a candidate', () => {
    const dragged: Rect = {
      height: 60,
      width: 100,
      x: 300,
      y: 351 + resolveDefaults.dockThreshold
    };
    const resolution = resolveAnchor({
      allowSnap: true,
      draggedRect: dragged,
      targets: [layerCandidate, otherCandidate]
    });
    expect(resolution?.placement.target).toEqual(layerTarget);
  });

  test('the layer is never gated by the halo', () => {
    const resolution = resolveAnchor({
      allowSnap: false,
      draggedRect: { height: 60, width: 100, x: 350, y: 270 },
      targets: [layerCandidate]
    });
    expect(resolution?.placement.target).toEqual(layerTarget);
  });

  test('the twelve pairings: eight side docks and four overlays, unique keys and pairs', () => {
    expect(elementPairings).toHaveLength(12);
    expect(new Set(elementPairings.map((pairing) => pairing.key)).size).toBe(
      12
    );
    expect(
      new Set(
        elementPairings.map(
          (pairing) => `${pairing.targetSite}>${pairing.selfSite}`
        )
      ).size
    ).toBe(12);
    expect(
      elementPairings.filter((pairing) => pairing.kind === 'side')
    ).toHaveLength(8);
    expect(
      findPairing({ selfSite: 'bottom-left', targetSite: 'top-left' })?.key
    ).toBe('above-start');
    expect(
      findPairing({ selfSite: 'center', targetSite: 'center' })
    ).toBeNull();
  });

  test('each side dock puts the element on the named side, touching', () => {
    for (const pairing of elementPairings) {
      if (pairing.kind !== 'side') {
        continue;
      }
      const at = placedTopLeft({
        offset: [0, 0],
        selfSite: pairing.selfSite,
        selfSize: size,
        targetRect: other,
        targetSite: pairing.targetSite
      });
      const placed: Rect = { ...at, height: size[1], width: size[0] };
      const touching = {
        above: placed.y + placed.height === other.y,
        below: placed.y === other.y + other.height,
        left: placed.x + placed.width === other.x,
        right: placed.x === other.x + other.width
      };
      expect(touching[pairing.side]).toBe(true);
    }
  });

  test('the layer offers nine corresponding pairs, an element twelve', () => {
    expect(sitePairsFor(layerTarget)).toHaveLength(9);
    expect(
      sitePairsFor(layerTarget).every(([target, self]) => target === self)
    ).toBe(true);
    expect(sitePairsFor({ id: 'x', kind: 'element' })).toHaveLength(12);
  });
});

describe('hysteresis', () => {
  const incumbent: Placement = {
    offset: [0, 0],
    selfSite: 'top-left',
    target: layerTarget,
    targetSite: 'top-left'
  };

  test('the incumbent holds until a challenger beats it by the margin', () => {
    // A 100-wide box on the layer's top edge at x: the top-left residual is x, the top residual |x + 50 - 400|.
    /** A 100 by 60 box on the layer's top edge at x. */
    const at = (x: number): Rect => ({ height: 60, width: 100, x, y: 0 });

    // x 180: top-left 180, top 170. 170 > 180 * 0.8, so the challenger has not beaten the incumbent by the margin.
    const held = resolveAnchor({
      allowSnap: false,
      draggedRect: at(180),
      incumbent,
      targets: [layerCandidate]
    });
    expect(held?.placement.targetSite).toBe('top-left');

    // Without an incumbent the nearest site wins outright.
    const free = resolveAnchor({
      allowSnap: false,
      draggedRect: at(180),
      targets: [layerCandidate]
    });
    expect(free?.placement.targetSite).toBe('top');

    // x 260: top-left 260, top 90. 90 < 260 * 0.8, so the challenger takes over.
    const beaten = resolveAnchor({
      allowSnap: false,
      draggedRect: at(260),
      incumbent,
      targets: [layerCandidate]
    });
    expect(beaten?.placement.targetSite).toBe('top');
  });

  test('a challenger must win holdMoves moves in a row before it replaces the candidate', () => {
    const a: Placement = incumbent;
    const b: Placement = { ...incumbent, selfSite: 'top', targetSite: 'top' };
    let tracker = stepTracker(idleTracker, a, 3);
    expect(tracker.candidate).toBe(a);
    tracker = stepTracker(tracker, b, 3);
    tracker = stepTracker(tracker, b, 3);
    expect(tracker.candidate).toBe(a);
    tracker = stepTracker(tracker, b, 3);
    expect(tracker.candidate).toBe(b);
  });

  test('a move that agrees with the candidate resets the challenger and keeps the latest offset', () => {
    const a: Placement = incumbent;
    const b: Placement = { ...incumbent, selfSite: 'top', targetSite: 'top' };
    const aMoved: Placement = { ...a, offset: [20, 0] };
    let tracker = stepTracker(idleTracker, a, 3);
    tracker = stepTracker(tracker, b, 3);
    tracker = stepTracker(tracker, b, 3);
    tracker = stepTracker(tracker, aMoved, 3);
    expect(tracker).toEqual({ candidate: aMoved, moves: 0, pending: null });
    tracker = stepTracker(tracker, b, 3);
    expect(tracker.candidate).toBe(aMoved);
  });
});
