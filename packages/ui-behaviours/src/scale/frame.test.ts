// spec: docs/specs/ui/behaviours.md#the-classic-frame
import { describe, expect, test } from 'bun:test';

import { frameFit, frameFitWidth } from './frame.ts';

describe('the width fit of the 4:3 frame', () => {
  test.each([
    [844, 390, 1.055, 633],
    [667, 375, 0.83375, 500.25],
    [740, 360, 0.925, 555]
  ])(
    'a %d x %d stage scales the frame to its width (%d), left and top 0, %d px tall',
    (width, height, scale, boxHeight) => {
      const fit = frameFitWidth(width, height);
      expect(fit.scale).toBeCloseTo(scale, 12);
      expect(fit.left).toBe(0);
      expect(fit.top).toBe(0);
      expect(fit.width).toBe(width);
      expect(fit.height).toBeCloseTo(boxHeight, 9);
    }
  );

  test.each([
    [800, 600],
    [1024, 768],
    [600, 470],
    [1000, 1000]
  ])(
    'a %d x %d stage no wider than 4:3 gives exactly frameFit',
    (width, height) => {
      expect(frameFitWidth(width, height)).toEqual(frameFit(width, height));
    }
  );

  test('a wide stage differs from frameFit, which contains the frame by height', () => {
    expect(frameFitWidth(844, 390).scale).toBeGreaterThan(
      frameFit(844, 390).scale
    );
  });

  test('a stage with no area fits nothing at scale 1', () => {
    expect(frameFitWidth(0, 390)).toEqual(frameFit(0, 390));
    expect(frameFitWidth(844, 0).scale).toBe(1);
  });

  test('a custom frame scales by its own width', () => {
    const fit = frameFitWidth(500, 100, { height: 100, width: 250 });
    expect(fit.scale).toBe(2);
    expect(fit.height).toBe(200);
  });
});
