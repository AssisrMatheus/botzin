import { expect, test } from 'bun:test';

import { selectMapLook } from '../stack/modern-look.ts';
import {
  foliageWindLevers,
  foliageWindState,
  isSwayingStatic,
  stepFoliageWind
} from './foliage-wind.ts';

/** A frame of the sky record at `seconds` with the wind `(x, y)` at `speed`. */
const frame = (seconds: number, x: number, y: number, speed: number) => ({
  seconds,
  windSpeed: speed,
  windX: x,
  windY: y
});

// spec: docs/modern-rendering/time-of-day-weather.md#61-foliage-sway
test('the sway snaps to a new clock, maps Torque y to scene -z and scales by speed over 7', () => {
  selectMapLook('world_1');
  stepFoliageWind(frame(100, 0, 1, 7), true);

  expect(foliageWindState.on).toBe(true);
  expect(foliageWindState.directionX).toBeCloseTo(0, 6);
  expect(foliageWindState.directionZ).toBeCloseTo(-1, 6);
  expect(foliageWindState.strength).toBeCloseTo(1, 6);
});

// spec: docs/modern-rendering/time-of-day-weather.md#61-foliage-sway
test('a change of wind eases over the ease time instead of snapping', () => {
  selectMapLook('world_1');
  stepFoliageWind(frame(200, 1, 0, 7), true);
  stepFoliageWind(frame(200.016, 1, 0, 0), true);

  const { calm } = foliageWindLevers.defaults;

  expect(foliageWindState.strength).toBeLessThan(1);
  expect(foliageWindState.strength).toBeGreaterThan(calm);
});

// spec: docs/modern-rendering/time-of-day-weather.md#61-foliage-sway
test("swamp's look doubles the wind's share of the strength", () => {
  const { calm } = foliageWindLevers.defaults;

  selectMapLook('swamp');
  stepFoliageWind(frame(300, 1, 0, 3.5), true);
  expect(foliageWindState.strength).toBeCloseTo(calm + (1 - calm), 6);
  selectMapLook('world_1');
  stepFoliageWind(frame(400, 1, 0, 3.5), true);
  expect(foliageWindState.strength).toBeCloseTo(calm + (1 - calm) * 0.5, 6);
});

// spec: docs/modern-rendering/time-of-day-weather.md#61-foliage-sway
test('only the tree statics sway', () => {
  expect(isSwayingStatic('scene/tree.dts')).toBe(true);
  expect(isSwayingStatic('scene/palmtree.dts')).toBe(true);
  expect(isSwayingStatic('scene/alientree.dts')).toBe(true);
  expect(isSwayingStatic('scene/tombstone1.dts')).toBe(false);
  expect(isSwayingStatic('Rocks/Rock1/rock1.dts')).toBe(false);
});
