// spec: docs/specs/ui/behaviours.md#dragging
import { describe, expect, test } from 'bun:test';

import { accumulatedScale } from '../scale/model.ts';
import {
  dragDeclarations,
  dragDelta,
  dragThreshold,
  isDrag,
  movedRect,
  toLayerRect
} from './delta.ts';

describe('drag deltas', () => {
  test('the delta is the pointer movement in layer units', () => {
    expect(dragDelta({ x: 100, y: 100 }, { x: 130, y: 70 }, 1)).toEqual([
      30, -30
    ]);
  });

  test('a scaled layer divides the movement by its scale', () => {
    expect(dragDelta({ x: 0, y: 0 }, { x: 30, y: -15 }, 1.5)).toEqual([
      20, -10
    ]);
    expect(dragDelta({ x: 0, y: 0 }, { x: 10, y: 10 }, 0.5)).toEqual([20, 20]);
  });

  test('a scale that is not positive and finite counts as 1', () => {
    for (const scale of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(dragDelta({ x: 0, y: 0 }, { x: 7, y: 9 }, scale)).toEqual([7, 9]);
    }
  });

  test('movedRect moves the start box by the delta and keeps its size', () => {
    expect(movedRect({ height: 30, width: 40, x: 10, y: 20 }, [5, -5])).toEqual(
      { height: 30, width: 40, x: 15, y: 15 }
    );
  });
});

describe('the drag threshold', () => {
  test('a press becomes a drag at 3 px on either axis', () => {
    expect(dragThreshold).toBe(3);
    expect(isDrag(2, 2)).toBe(false);
    expect(isDrag(3, 0)).toBe(true);
    expect(isDrag(0, -3)).toBe(true);
    expect(isDrag(5, 5, 10)).toBe(false);
  });
});

describe('screen to layer conversions', () => {
  test('accumulated scale is rendered over layout width; an unmeasured layer is 1', () => {
    expect(accumulatedScale(1200, 800)).toBe(1.5);
    expect(accumulatedScale(0, 0)).toBe(1);
  });

  test('a measured box becomes layer-local and unscaled', () => {
    const layer = { height: 900, left: 100, top: 50, width: 1200 };
    expect(
      toLayerRect({ height: 60, left: 160, top: 80, width: 90 }, layer, 1.5)
    ).toEqual({ height: 40, width: 60, x: 40, y: 20 });
  });

  test('the drag declarations are a translate plus --drag-x and --drag-y', () => {
    expect(dragDeclarations([12, -4.5])).toEqual([
      ['translate', '12px -4.5px'],
      ['--drag-x', '12px'],
      ['--drag-y', '-4.5px']
    ]);
  });
});
