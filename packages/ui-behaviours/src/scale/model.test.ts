// spec: docs/specs/ui/behaviours.md#the-scale-model
import { describe, expect, test } from 'bun:test';

import { placedTopLeft, residualOffset } from '../anchor/geometry.ts';
import { type AnchorSite } from '../anchor/model.ts';
import { maxOffsetFor } from '../window/persist.ts';
import { classicFrame, frameFit, layerUnits } from './frame.ts';
import {
  accumulatedScale,
  clampUserScale,
  devicePixelsPerUnit,
  scaleRange,
  snapScale,
  stepUserScale,
  uiScale,
  userScaleRange
} from './model.ts';
import { scaleAttrs } from './style.ts';
import { zoomStepOfKey, zoomStepOfWheel } from './zoom.ts';

/**
 * A display seen through the page: `width` by `height` physical pixels, the OS display scale `os` and the browser zoom
 * `zoom`. The page sees a CSS stage of physical / (os x zoom) and a pixel ratio of os x zoom.
 */
const page = (width: number, height: number, os: number, zoom: number) => ({
  cssHeight: height / (os * zoom),
  cssWidth: width / (os * zoom),
  dpr: os * zoom
});

/** Device pixels `units` layer units cover at a scale on a page. */
const devicePixels = (units: number, scale: number, dpr: number) =>
  units * devicePixelsPerUnit(scale, dpr);

describe('the user multiplier (the setting seam)', () => {
  test('clamps to 0.5..2 and snaps to 0.25; anything not a number is 1', () => {
    expect(clampUserScale(1.3)).toBe(1.25);
    expect(clampUserScale(9)).toBe(userScaleRange.max);
    expect(clampUserScale(0.1)).toBe(userScaleRange.min);
    expect(clampUserScale(Number.NaN)).toBe(1);
    expect(clampUserScale('2')).toBe(1);
  });

  test('steps up, down and back to 1, inside the range', () => {
    expect(stepUserScale(1, 1)).toBe(1.25);
    expect(stepUserScale(1, -1)).toBe(0.75);
    expect(stepUserScale(2, 1)).toBe(2);
    expect(stepUserScale(0.5, -1)).toBe(0.5);
    expect(stepUserScale(1.75, 0)).toBe(1);
  });

  test('a custom range is honoured', () => {
    expect(stepUserScale(2.25, 1, { max: 2.5, min: 1, step: 0.25 })).toBe(2.5);
    expect(clampUserScale(0.75, { max: 2.5, min: 1, step: 0.25 })).toBe(1);
  });
});

describe('the effective scale', () => {
  test('is base times user, clamped to 0.5..3', () => {
    expect(uiScale({ base: 1, user: 1.5 })).toBe(1.5);
    expect(uiScale({ base: 1.6, user: 1.25 })).toBe(2);
    expect(uiScale({ base: 2.4, user: 2 })).toBe(scaleRange.max);
    expect(uiScale({ base: 0.3, user: 1 })).toBe(scaleRange.min);
  });

  test('a base or user that is not positive and finite counts as 1', () => {
    expect(uiScale({ base: Number.NaN, user: 1.5 })).toBe(1.5);
    expect(uiScale({ base: 1.2, user: 0 })).toBe(1.2);
  });

  test('accumulated scale is rendered over layout width; an unmeasured layer is 1', () => {
    expect(accumulatedScale(1200, 800)).toBe(1.5);
    expect(accumulatedScale(5, 0)).toBe(1);
  });
});

describe('DPI and browser zoom', () => {
  test.each([1, 1.25, 1.5, 2, 3])(
    'a CSS-pixel UI (base 1) has the same physical size at OS scale %d',
    (os) => {
      const view = page(1920 * os, 1080 * os, os, 1);
      const scale = uiScale({ base: 1, user: 1 });
      // 100 units cover 100 CSS pixels, so 100 x os device pixels: the same physical size on every display.
      expect(devicePixels(100, scale, view.dpr)).toBeCloseTo(100 * os, 9);
    }
  );

  test.each([0.5, 0.8, 1.25, 1.5, 2])(
    'browser zoom %d grows a CSS-pixel UI by the zoom',
    (zoom) => {
      const at100 = page(2560, 1440, 1, 1);
      const zoomed = page(2560, 1440, 1, zoom);
      const before = devicePixels(
        100,
        uiScale({ base: 1, user: 1 }),
        at100.dpr
      );
      const after = devicePixels(
        100,
        uiScale({ base: 1, user: 1 }),
        zoomed.dpr
      );
      expect(after / before).toBeCloseTo(zoom, 9);
    }
  );

  // spec: docs/specs/ui/behaviours.md#browser-zoom
  test.each([0.8, 1.25, 1.5, 2])(
    'a fitted base cancels browser zoom %d (the ADR 0035 conflict)',
    (zoom) => {
      const at100 = page(1920, 1080, 1.25, 1);
      const zoomed = page(1920, 1080, 1.25, zoom);
      /** The fitted Classic base for a page. */
      const base = (view: ReturnType<typeof page>) =>
        frameFit(view.cssWidth, view.cssHeight).scale;
      const before = devicePixels(800, base(at100), at100.dpr);
      const after = devicePixels(800, base(zoomed), zoomed.dpr);
      // The 800-unit frame covers the 4:3 box's 1440 device pixels whatever the zoom.
      expect(before).toBeCloseTo(1440, 9);
      expect(after).toBeCloseTo(1440, 9);
    }
  );

  test('the user multiplier still scales a fitted base', () => {
    const view = page(1920, 1080, 1, 1);
    const scale = uiScale({
      base: frameFit(view.cssWidth, view.cssHeight).scale,
      user: 1.25
    });
    expect(devicePixels(800, scale, view.dpr)).toBeCloseTo(1800, 9);
  });
});

describe('pixel snapping', () => {
  test.each([
    [1.6, 1, 8, 1.625],
    [1.6, 2, 8, 1.625],
    [1.25, 1.25, 8, 1.3],
    [1, 1.5, 8, 1],
    [1.25, 1, 2, 1.5],
    [0.01, 1, 8, 0.125]
  ])('scale %d at DPR %d, unit %d snaps to %d', (scale, dpr, unit, snapped) => {
    expect(snapScale(scale, dpr, unit)).toBeCloseTo(snapped, 12);
    expect(Number.isInteger(Math.round(snapped * dpr * unit * 1e9) / 1e9)).toBe(
      true
    );
  });

  test('bad inputs leave the scale as it is', () => {
    expect(snapScale(1.3, 0, 8)).toBe(1.3);
    expect(snapScale(1.3, 1, Number.NaN)).toBe(1.3);
  });
});

describe('the 4:3 frame', () => {
  test.each([
    [800, 600, 1, 0, 0],
    [1024, 768, 1.28, 0, 0],
    [1366, 768, 1.28, 171, 0],
    [1920, 1080, 1.8, 240, 0],
    [1000, 1000, 1.25, 0, 125]
  ])(
    'a %d x %d stage fits the 800x600 frame at %d, offset %d, %d',
    (width, height, scale, left, top) => {
      const fit = frameFit(width, height);
      expect(fit.scale).toBeCloseTo(scale, 12);
      expect(fit.left).toBeCloseTo(left, 12);
      expect(fit.top).toBeCloseTo(top, 12);
      expect(fit.width / fit.height).toBeCloseTo(4 / 3, 12);
    }
  );

  test('a stage with no area fits nothing at scale 1', () => {
    expect(frameFit(0, 600)).toEqual({
      height: 0,
      left: 0,
      scale: 1,
      top: 0,
      width: 0
    });
  });

  test('at multiplier 1 the layer is the authored frame; a larger multiplier gives fewer units', () => {
    const fit = frameFit(1366, 768);
    expect(
      layerUnits(fit.width, fit.height, uiScale({ base: fit.scale, user: 1 }))
    ).toEqual(classicFrame);
    const big = layerUnits(
      fit.width,
      fit.height,
      uiScale({ base: fit.scale, user: 1.25 })
    );
    expect(big.width).toBeCloseTo(640, 9);
    expect(big.height).toBeCloseTo(480, 9);
  });

  test('an authored control anchored at any site lands where the scaled frame puts it, at multiplier 1', () => {
    const fit = frameFit(1366, 768);
    const scale = uiScale({ base: fit.scale, user: 1 });
    const units = layerUnits(fit.width, fit.height, scale);
    const layerRect = { height: units.height, width: units.width, x: 0, y: 0 };
    // A 120x40 control at (640, 520) of the 800x600 frame: ADR 0023 shows it at box + authored x box/800.
    const control = { height: 40, width: 120, x: 640, y: 520 };
    const sites: readonly AnchorSite[] = [
      'top-left',
      'bottom-right',
      'center',
      'right'
    ];
    for (const site of sites) {
      const offset = residualOffset({
        selfRect: control,
        selfSite: site,
        targetRect: layerRect,
        targetSite: site
      });
      const placed = placedTopLeft({
        offset,
        selfSite: site,
        selfSize: [120, 40],
        targetRect: layerRect,
        targetSite: site
      });
      expect(fit.left + placed.x * scale).toBeCloseTo(
        fit.left + control.x * fit.scale,
        9
      );
      expect(fit.top + placed.y * scale).toBeCloseTo(
        fit.top + control.y * fit.scale,
        9
      );
    }
  });

  test('at a larger multiplier a bottom-right control keeps its corner and its authored size in units', () => {
    const fit = frameFit(1920, 1080);
    const scale = uiScale({ base: fit.scale, user: 1.5 });
    const units = layerUnits(fit.width, fit.height, scale);
    // 8 units in from the bottom-right corner of the 800x600 frame.
    const placed = placedTopLeft({
      offset: [-8, -8],
      selfSite: 'bottom-right',
      selfSize: [120, 40],
      targetRect: { height: units.height, width: units.width, x: 0, y: 0 },
      targetSite: 'bottom-right'
    });
    expect((placed.x + 120 + 8) * scale).toBeCloseTo(fit.width, 9);
    expect((placed.y + 40 + 8) * scale).toBeCloseTo(fit.height, 9);
  });
});

describe('zoom chords', () => {
  test('Ctrl or Cmd with plus, equals, minus, underscore or 0', () => {
    /** A key chord with the given modifiers. */
    const chord = (
      key: string,
      mods: Partial<{
        altKey: boolean;
        ctrlKey: boolean;
        metaKey: boolean;
      }> = {}
    ) => ({
      altKey: false,
      ctrlKey: false,
      key,
      metaKey: false,
      ...mods
    });
    expect(zoomStepOfKey(chord('=', { ctrlKey: true }))).toBe(1);
    expect(zoomStepOfKey(chord('+', { metaKey: true }))).toBe(1);
    expect(zoomStepOfKey(chord('-', { ctrlKey: true }))).toBe(-1);
    expect(zoomStepOfKey(chord('_', { ctrlKey: true }))).toBe(-1);
    expect(zoomStepOfKey(chord('0', { metaKey: true }))).toBe(0);
    expect(zoomStepOfKey(chord('='))).toBeNull();
    expect(
      zoomStepOfKey(chord('=', { altKey: true, ctrlKey: true }))
    ).toBeNull();
    expect(zoomStepOfKey(chord('a', { ctrlKey: true }))).toBeNull();
  });

  test('Ctrl with the wheel: up is in, down is out', () => {
    expect(zoomStepOfWheel(-120, true)).toBe(1);
    expect(zoomStepOfWheel(53, true)).toBe(-1);
    expect(zoomStepOfWheel(-120, false)).toBeNull();
    expect(zoomStepOfWheel(0, true)).toBeNull();
  });
});

describe('outputs', () => {
  test('the layer writes its scale and multiplier once known, and nothing before', () => {
    expect(scaleAttrs(undefined, 1)).toEqual({
      'data-ui-scale-layer': '',
      'data-ui-scaled': undefined,
      style: {}
    });
    expect(scaleAttrs(1.28, 1)).toEqual({
      'data-ui-scale-layer': '',
      'data-ui-scaled': '',
      style: { '--ui-scale': '1.28', '--ui-user-scale': '1' }
    });
  });

  test('device pixels per unit is scale times DPR (the canvas seam)', () => {
    expect(devicePixelsPerUnit(1.28, 2)).toBe(2.56);
    expect(devicePixelsPerUnit(Number.NaN, 2)).toBe(2);
  });

  test('the hydration bound is the stage’s longer side in layer units', () => {
    expect(maxOffsetFor(1920, 1080, 1.5)).toBe(1280);
    expect(maxOffsetFor(1920, 1080, 0)).toBe(1920);
  });
});
