// T-420: the canvas HUD (radar, wind compass, nameplates) follows the DOM HUD's user multiplier through one seam (ADR 0035
// Decision 5): at 1.25 each is 1.25 times its size at 1 and stays at its site; at 1 every value is today's (ADR 0023).
import type { AnchorSite } from '@botzin/ui-behaviours/anchor';

import { placedTopLeft } from '@botzin/ui-behaviours/anchor';
import { frameFit, layerUnits, uiScale } from '@botzin/ui-behaviours/scale';
import { describe, expect, test } from 'bun:test';

import { createGameBus } from '../../../shell/game-bus.ts';
import {
  classicBox,
  classicZoom,
  type Rect,
  relativeRect,
  WIND_ARROW_RECT,
  WIND_ARROW_SITE,
  windArrowRect
} from '../../../shell/hud/classic-layout.ts';
import {
  RADAR_RECT,
  RADAR_SITE,
  radarRect
} from '../../../shell/hud/radar-rule.ts';
import { plateBox, plateDrawScale } from './nameplate-rules.ts';
import { createUiZoom } from './ui-zoom.ts';

/** Stages the HUD is laid out in, CSS pixels: the original's, two 4:3, two wide, one tall. */
const STAGES: readonly (readonly [number, number])[] = [
  [800, 600],
  [1024, 768],
  [1280, 720],
  [1366, 768],
  [1920, 1080],
  [2520, 1080],
  [3840, 1080],
  [900, 1200]
];

/** The multipliers the zoom keys step through around the default. */
const MULTIPLIERS = [0.75, 1, 1.25, 1.5] as const;

/**
 * A control's rectangle at multiplier 1: the control inside the box at the box's scale (`relativeRect`), the box's
 * margins on a taller stage joined to the stage's top and bottom edges (the HUD spans the stage's height).
 */
const today = (
  authored: Rect,
  site: AnchorSite,
  width: number,
  height: number
) => {
  const box = classicBox(width, height);
  const inside = relativeRect(authored, box);

  return {
    height: inside.height,
    left: width - box.width + inside.left,
    top: inside.top + (site.startsWith('bottom') ? height - box.height : 0),
    width: inside.width
  };
};

/** The point of a rectangle at a corner site. */
const corner = (rect: Rect, site: AnchorSite) => ({
  x: rect.left + (site.endsWith('right') ? rect.width : 0),
  y: rect.top + (site.startsWith('bottom') ? rect.height : 0)
});

/**
 * Where the DOM HUD puts an authored control anchored at `site` at multiplier `user`: the placement rule of
 * `shell/match-hud/hud-layout.ts` (`hudPlacement`) resolved by `@botzin/ui-behaviours` in the scale layer, then brought
 * to the stage by the layer's zoom.
 */
const domRect = (
  authored: Rect,
  site: AnchorSite,
  width: number,
  height: number,
  user: number
) => {
  const fit = frameFit(width, height);
  const scale = uiScale({ base: fit.scale, user });
  const units = layerUnits(fit.width, height, scale);
  const right = site.endsWith('right');
  const bottom = site.startsWith('bottom');
  const placed = placedTopLeft({
    offset: [
      right ? authored.left + authored.width - 800 : authored.left,
      bottom ? authored.top + authored.height - 600 : authored.top
    ],
    selfSite: site,
    selfSize: [authored.width, authored.height],
    targetRect: { height: units.height, width: units.width, x: 0, y: 0 },
    targetSite: site
  });

  return {
    height: authored.height * scale,
    left: (right ? width - fit.width : 0) + placed.x * scale,
    top: placed.y * scale,
    width: authored.width * scale
  };
};

/** The canvas controls with their authored rectangle, their site and their layout rule. */
const CONTROLS = [
  { authored: RADAR_RECT, name: 'radar', rect: radarRect, site: RADAR_SITE },
  {
    authored: WIND_ARROW_RECT,
    name: 'wind compass',
    rect: windArrowRect,
    site: WIND_ARROW_SITE
  }
] as const;

describe('the seam: the bus multiplier, read on a change', () => {
  test('the zoom is 1 until the user steps the multiplier on the bus to 1.25, then 1.25; back to 1 with 0', () => {
    const bus = createGameBus();
    const seam = createUiZoom();
    const stage = { cssHeight: 768, cssWidth: 1366 };
    const stop = seam.follow(bus);

    expect(seam.sync(stage)).toBe(false);
    expect(seam.zoom()).toBe(1);
    bus.dispatch({ direction: 1, type: 'hud/step-scale' });
    expect(bus.getState().settings.userScale).toBe(1.25);
    expect(seam.sync(stage)).toBe(true);
    expect(seam.zoom()).toBe(1.25);
    // Nothing changed: no new zoom on the next frame.
    expect(seam.sync(stage)).toBe(false);
    bus.dispatch({ direction: 0, type: 'hud/step-scale' });
    expect(seam.sync(stage)).toBe(true);
    expect(seam.zoom()).toBe(1);
    stop();
    // Unsubscribed: a later step no longer reaches the seam.
    bus.dispatch({ direction: 1, type: 'hud/step-scale' });
    expect(seam.sync(stage)).toBe(false);
    expect(seam.zoom()).toBe(1);
  });

  test('an empty stage keeps the zoom it has', () => {
    const bus = createGameBus();
    const seam = createUiZoom();

    seam.follow(bus);
    bus.dispatch({ direction: 1, type: 'hud/step-scale' });
    expect(seam.sync({ cssHeight: 0, cssWidth: 0 })).toBe(false);
    expect(seam.zoom()).toBe(1);
  });

  test('the zoom is the DOM layer scale over the box fit: exactly the multiplier inside the bounds, clamped like the layer', () => {
    for (const [width, height] of STAGES) {
      expect(classicZoom(width, height, 1)).toBe(1);

      for (const user of MULTIPLIERS) {
        expect(classicZoom(width, height, user)).toBeCloseTo(user, 12);
      }
    }

    // 1920x1080: fit 1.8, multiplier 2 gives 3.6, which the layer clamps to 3.
    expect(classicZoom(1920, 1080, 2)).toBeCloseTo(3 / 1.8, 12);
  });
});

describe('the radar and the wind compass', () => {
  test('at multiplier 1 every rectangle is the one the 800x600 frame gives, unchanged', () => {
    for (const { authored, rect, site } of CONTROLS) {
      for (const [width, height] of STAGES) {
        const zoom = classicZoom(width, height, 1);

        expect(rect(width, height, zoom)).toEqual(
          today(authored, site, width, height)
        );
        expect(rect(width, height)).toEqual(
          today(authored, site, width, height)
        );
      }
    }
  });

  test('at multiplier 1.25 each is 1.25 times its size at 1 and keeps its corner at the viewport edge', () => {
    for (const { rect, site } of CONTROLS) {
      for (const [width, height] of STAGES) {
        const boxCorner = corner({ height, left: 0, top: 0, width }, site);
        const one = rect(width, height, classicZoom(width, height, 1));
        const big = rect(width, height, classicZoom(width, height, 1.25));

        expect(big.width).toBeCloseTo(one.width * 1.25, 9);
        expect(big.height).toBeCloseTo(one.height * 1.25, 9);

        const at1 = corner(one, site);
        const at125 = corner(big, site);

        expect(at125.x - boxCorner.x).toBeCloseTo(
          (at1.x - boxCorner.x) * 1.25,
          9
        );
        expect(at125.y - boxCorner.y).toBeCloseTo(
          (at1.y - boxCorner.y) * 1.25,
          9
        );
      }
    }
  });

  test('on a tall stage the radar keeps the stage top and the wind compass the stage bottom, at the offsets they have in the 4:3 box', () => {
    // 1445x1318: the 1445x1083.75 box leaves 117.125 px above and below.
    const box = classicBox(1445, 1318);
    const margin = (1318 - box.height) / 2;
    const radar = radarRect(1445, 1318);
    const wind = windArrowRect(1445, 1318);
    const radarInBox = radarRect(1445, box.height);
    const windInBox = windArrowRect(1445, box.height);

    expect(margin).toBeCloseTo(117.125, 9);
    expect(radar.top).toBe(radarInBox.top);
    expect(1318 - (wind.top + wind.height)).toBeCloseTo(
      box.height - (windInBox.top + windInBox.height),
      9
    );
    expect(wind.top - windInBox.top).toBeCloseTo(1318 - box.height, 9);
    expect(radar.left).toBe(radarInBox.left);
  });

  test('the radar keeps the top-right corner and the wind compass the bottom-right one', () => {
    expect(RADAR_SITE).toBe('top-right');
    expect(WIND_ARROW_SITE).toBe('bottom-right');
  });

  test('at 0.75, 1, 1.25 and 1.5 each lands where the DOM HUD anchors the same control, within the box rounding', () => {
    for (const { authored, rect, site } of CONTROLS) {
      for (const [width, height] of STAGES) {
        for (const user of MULTIPLIERS) {
          const zoom = classicZoom(width, height, user);
          const canvas = rect(width, height, zoom);
          const dom = domRect(authored, site, width, height, user);
          // The canvas cuts the control to whole box pixels at zoom 1 (`relativeRect`): under one pixel per edge, times
          // the zoom.
          const slack = zoom + 1e-9;

          expect(Math.abs(canvas.left - dom.left)).toBeLessThan(slack);
          expect(Math.abs(canvas.top - dom.top)).toBeLessThan(slack);
          expect(Math.abs(canvas.width - dom.width)).toBeLessThan(slack);
          expect(Math.abs(canvas.height - dom.height)).toBeLessThan(slack);
        }
      }
    }
  });
});

describe('the nameplates', () => {
  test("a plate's text and bar are drawn at the box scale at multiplier 1 and 1.25 times it at 1.25", () => {
    for (const [width, height] of STAGES) {
      const box = plateBox(width, height);

      expect(plateDrawScale(box, classicZoom(width, height, 1))).toBe(
        box.scale
      );
      expect(plateDrawScale(box, classicZoom(width, height, 1.25))).toBeCloseTo(
        box.scale * 1.25,
        12
      );
    }
  });
});
