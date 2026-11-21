import type { HudView } from '@botzin/snapshot/types';

import { expect, test } from 'bun:test';

import { createSnowWind } from './snow-wind.ts';

/** A horizontal wind from the match snapshot at one tick and interpolation fraction. */
const snapshot = (
  tick: number,
  alpha: number,
  x: number,
  y: number,
  speed: number
) => ({
  alpha,
  hud: {
    windDirection: [x, y, 0] satisfies HudView['windDirection'],
    windSpeed: speed
  },
  tick
});

// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
test('snow integrates wind at tick boundaries between draws, including reversal, calm and restart', () => {
  const wind = createSnowWind();
  wind.onTick(snapshot(0, 0, 1, 0, 2));
  wind.onTick(snapshot(1, 0, 1, 0, 2));
  expect(wind.draw(snapshot(1, 0.25, 1, 0, 2))).toEqual([2.5, 0, 0]);
  wind.onTick(snapshot(2, 0, -1, 0, 6));
  wind.onTick(snapshot(3, 0, 0, 1, 4));
  expect(wind.draw(snapshot(3, 0.5, 0, 1, 4))).toEqual([-4.5, 2, 0]);
  expect(wind.draw(snapshot(3, 0.5, 0, 1, 4))).toEqual([0, 0, 0]);
  wind.onTick(snapshot(4, 0, 0, 1, 0));
  expect(wind.draw(snapshot(4, 0.5, 0, 1, 0))).toEqual([0, 2, 0]);
  wind.onTick(snapshot(5, 0, 0, 1, 0));
  expect(wind.draw(snapshot(5, 0.5, 0, 1, 0))).toEqual([0, 0, 0]);
  wind.onTick(snapshot(0, 0, 0, -1, 1));
  wind.onTick(snapshot(1, 0, 0, -1, 1));
  expect(wind.draw(snapshot(1, 0, 0, -1, 1))).toEqual([0, -1, 0]);
});
