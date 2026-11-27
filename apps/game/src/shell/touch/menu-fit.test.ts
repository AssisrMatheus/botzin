// spec: docs/specs/ui/classic-menu.md#touch-only-small-screens
import { frameFit, frameFitWidth } from '@botzin/ui-behaviours/scale';
import { describe, expect, test } from 'bun:test';

import { menuFit, menuFitMode } from './menu-fit.ts';

describe('menu fit', () => {
  // Design section 9, check 5 and mutation 8: desktop, a 1024x768 tablet and every non-touch stage keep frameFit.
  test.each([
    [1280, 720],
    [1024, 768],
    [844, 390],
    [390, 844],
    [1440, 900],
    [667, 375]
  ])('a %d x %d stage without touch-only equals frameFit', (width, height) => {
    expect(menuFitMode(width, height, false)).toBe('contain');
    expect(menuFit(width, height, false)).toEqual(frameFit(width, height));
  });

  test.each([
    [1024, 768],
    [1366, 1024],
    [1280, 800],
    [768, 1024],
    [932, 480]
  ])(
    'a touch-only %d x %d stage, not very small, equals frameFit',
    (width, height) => {
      expect(menuFitMode(width, height, true)).toBe('contain');
      expect(menuFit(width, height, true)).toEqual(frameFit(width, height));
    }
  );

  test.each([
    [844, 390],
    [667, 375],
    [740, 360],
    [932, 430]
  ])(
    'a touch-only landscape %d x %d phone fits the width and pans',
    (width, height) => {
      expect(menuFitMode(width, height, true)).toBe('width');
      const fit = menuFit(width, height, true);
      expect(fit).toEqual(frameFitWidth(width, height));
      expect(fit.scale).toBeCloseTo(width / 800, 12);
      expect(fit.height).toBeGreaterThan(height);
    }
  );

  test.each([
    [390, 844],
    [360, 740],
    [375, 667]
  ])(
    'a touch-only portrait %d x %d phone asks to rotate over the contained frame',
    (width, height) => {
      expect(menuFitMode(width, height, true)).toBe('rotate');
      expect(menuFit(width, height, true)).toEqual(frameFit(width, height));
    }
  );

  test('an unmeasured stage contains, so nothing divides by zero', () => {
    expect(menuFitMode(0, 0, true)).toBe('contain');
    expect(menuFit(0, 0, true)).toEqual(frameFit(0, 0));
  });
});
