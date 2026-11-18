// The radar lever group's defaults against the values their citations name (`docs/research/play-gui.md`, "The radar (T-160)").
import { expect, test } from 'bun:test';

import { radarLevers, radarParams } from './radar-params.ts';

test('the defaults are the values `GuiRadarCtrl` carries in the original', () => {
  expect(radarLevers.defaults).toEqual({
    botPointSize: 3,
    compassAlpha: 0.7,
    radiusScale: 0.9,
    range: 400,
    show: true,
    targetPointSize: 6
  });
});

test('the live values start at the defaults', () => {
  expect(radarParams.range).toBe(400);
  expect(radarParams.radiusScale).toBe(0.9);
});
