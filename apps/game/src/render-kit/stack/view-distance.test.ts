// spec: docs/modern-rendering/quality-tiers.md#texture-filtering-and-view-distance-as-built-t-465
import { expect, test } from 'bun:test';

import { scaledHaze, viewDistanceOf } from './view-distance.ts';

test('view distance reads the scale, clamped to the slider, 1 when absent (T-465)', () => {
  expect(viewDistanceOf({})).toBe(1);
  expect(viewDistanceOf({ 'view.distanceScale': 1.5 })).toBe(1.5);
  expect(viewDistanceOf({ 'view.distanceScale': 9 })).toBe(2);
  expect(viewDistanceOf({ 'view.distanceScale': 0.1 })).toBe(0.5);
});

test('the haze keeps its curve: start and end move by the same scale (T-465)', () => {
  const mission = {
    color: [0.8, 0.8, 0.8],
    distance: 300,
    visibleDistance: 500
  };
  const far = scaledHaze(mission, 1.5);

  expect(far).toEqual({
    color: mission.color,
    distance: 450,
    visibleDistance: 750
  });
  expect(far.distance / far.visibleDistance).toBe(
    mission.distance / mission.visibleDistance
  );
  expect(scaledHaze(mission, 1)).toEqual(mission);
});
