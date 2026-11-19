// spec: docs/specs/ui/behaviours.md#cycle-prevention
import { describe, expect, test } from 'bun:test';

import {
  clampOffset,
  clampPoint,
  keepReachable,
  reachableStrip
} from './clamp.ts';
import { layerTarget, type Placement } from './model.ts';
import { reifyChildren } from './reify.ts';
import { anchorAttrs, anchorNameOf, placementStyle } from './style.ts';
import {
  childIdsOf,
  descendantIdsOf,
  isAcyclicTarget,
  type PlacedRecord,
  topologicalOrder
} from './tree.ts';

/** A placement on another element's bottom-left, offset by `offset`. */
const under = (
  id: string,
  offset: readonly [number, number] = [0, 4]
): { placement: Placement } => ({
  placement: {
    offset,
    selfSite: 'top-left',
    target: { id, kind: 'element' },
    targetSite: 'bottom-left'
  }
});

/** A placement on the layer's top-left. */
const onLayer = (
  offset: readonly [number, number] = [8, 8]
): { placement: Placement } => ({
  placement: {
    offset,
    selfSite: 'top-left',
    target: layerTarget,
    targetSite: 'top-left'
  }
});

// chat <- score <- timer; board on the layer.
const placed: PlacedRecord = {
  board: onLayer(),
  chat: onLayer(),
  score: under('chat'),
  timer: under('score')
};

describe('the anchor tree', () => {
  test('children and descendants follow the placements', () => {
    expect(childIdsOf(placed, 'chat')).toEqual(['score']);
    expect([...descendantIdsOf(placed, 'chat')].sort()).toEqual([
      'score',
      'timer'
    ]);
    expect(descendantIdsOf(placed, 'board').size).toBe(0);
  });

  test('anchoring to itself or to a descendant is a cycle', () => {
    expect(isAcyclicTarget(placed, 'chat', 'chat')).toBe(false);
    expect(isAcyclicTarget(placed, 'chat', 'timer')).toBe(false);
    expect(isAcyclicTarget(placed, 'timer', 'board')).toBe(true);
  });

  test('DOM order puts every anchor before what it anchors, seeded by sorted ids, not by stacking', () => {
    expect(
      topologicalOrder(placed, ['timer', 'score', 'chat', 'board'])
    ).toEqual(['board', 'chat', 'score', 'timer']);
    expect(
      topologicalOrder(placed, ['board', 'timer', 'chat', 'score'])
    ).toEqual(['board', 'chat', 'score', 'timer']);
  });

  test('a closed parent does not pull its child forward; a cycle still yields every id once', () => {
    expect(topologicalOrder(placed, ['timer', 'board'])).toEqual([
      'board',
      'timer'
    ]);
    const cyclic: PlacedRecord = { a: under('b'), b: under('a') };
    expect([...topologicalOrder(cyclic, ['a', 'b'])].sort()).toEqual([
      'a',
      'b'
    ]);
  });
});

describe('placement style', () => {
  test('a layer placement is plain percentages of the layer, both insets per axis from one site', () => {
    const style = placementStyle({
      offset: [-8, 12],
      selfSite: 'bottom-right',
      target: layerTarget,
      targetSite: 'center'
    });
    expect(style).toEqual({
      '--anchor-align': 'end',
      '--anchor-inset-bottom': 'calc(50% - 12px)',
      '--anchor-inset-left': 'calc(50% - 8px)',
      '--anchor-inset-right': 'calc(50% + 8px)',
      '--anchor-inset-top': 'calc(50% + 12px)',
      '--anchor-justify': 'right'
    });
  });

  test('every self site picks its justify and align keywords', () => {
    /** The justify and align keywords a self site gets. */
    const keywords = (selfSite: Placement['selfSite']) => {
      const style = placementStyle({
        offset: [0, 0],
        selfSite,
        target: layerTarget,
        targetSite: 'top-left'
      });
      return `${style['--anchor-justify']} ${style['--anchor-align']}`;
    };
    expect(keywords('top-left')).toBe('left start');
    expect(keywords('top')).toBe('center start');
    expect(keywords('top-right')).toBe('right start');
    expect(keywords('left')).toBe('left center');
    expect(keywords('center')).toBe('center center');
    expect(keywords('right')).toBe('right center');
    expect(keywords('bottom-left')).toBe('left end');
    expect(keywords('bottom')).toBe('center end');
    expect(keywords('bottom-right')).toBe('right end');
  });

  test('an element placement uses anchor() against the target name, with a fallback', () => {
    const style = placementStyle(under('chat window').placement);
    expect(style['--anchor-inset-top']).toBe(
      'calc(anchor(--anchor-chat-window bottom, 0px) + 4px)'
    );
    expect(style['--anchor-inset-bottom']).toBe(
      'calc(anchor(--anchor-chat-window bottom, 100%) - 4px)'
    );
    expect(style['--anchor-inset-left']).toBe(
      'calc(anchor(--anchor-chat-window left, 0px) + 0px)'
    );
    expect(style['--anchor-inset-right']).toBe(
      'calc(anchor(--anchor-chat-window left, 100%) + 0px)'
    );
  });

  test('anchor names are dashed idents; anchorAttrs adds the name only when asked', () => {
    expect(anchorNameOf('a.b/c')).toBe('--anchor-a-b-c');
    expect(anchorAttrs(onLayer().placement).style).not.toHaveProperty(
      '--anchor-name'
    );
    expect(
      anchorAttrs(onLayer().placement, 'score').style['--anchor-name']
    ).toBe('--anchor-score');
    expect(anchorAttrs(onLayer().placement)['data-anchored']).toBe('');
  });
});

describe('edge clamping', () => {
  test('clampPoint keeps a point in its box', () => {
    expect(
      clampPoint({ x: -5, y: 50 }, { maxX: 10, maxY: 20, minX: 0, minY: 0 })
    ).toEqual({ x: 0, y: 20 });
  });

  test('keepReachable leaves the reachable strip inside the layer', () => {
    expect(keepReachable({ x: 900, y: -40 }, [800, 600])).toEqual({
      x: 800 - reachableStrip,
      y: 0
    });
    expect(keepReachable({ x: 50, y: 50 }, [10, 10])).toEqual({ x: 0, y: 0 });
  });

  test('clampOffset bounds each axis and rounds', () => {
    expect(clampOffset([4000.4, -4000], 2000)).toEqual([2000, -2000]);
    expect(clampOffset([1.6, -1.4], 2000)).toEqual([2, -1]);
  });
});

describe('reifying the children of a closing element', () => {
  test('a measured child keeps its spot; an unmeasured one lands where its offset put it, kept reachable', () => {
    const record: PlacedRecord = {
      chat: onLayer(),
      far: under('chat', [2000, 0]),
      score: under('chat'),
      timer: under('score')
    };
    const reified = reifyChildren({
      closingId: 'chat',
      layerSize: [800, 600],
      measured: {
        chat: { height: 100, width: 200, x: 10, y: 20 },
        score: { height: 30, width: 50, x: 10, y: 124 }
      },
      placed: record
    });
    expect(reified).toEqual({
      far: {
        offset: [800 - reachableStrip, 120],
        selfSite: 'top-left',
        target: layerTarget,
        targetSite: 'top-left'
      },
      score: {
        offset: [10, 124],
        selfSite: 'top-left',
        target: layerTarget,
        targetSite: 'top-left'
      }
    });
  });

  test('nothing measured puts the child at the layer origin', () => {
    const reified = reifyChildren({
      closingId: 'chat',
      layerSize: [800, 600],
      measured: {},
      placed: { chat: onLayer(), score: under('chat') }
    });
    expect(reified.score?.offset).toEqual([0, 0]);
  });
});
