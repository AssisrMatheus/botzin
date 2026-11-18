// T-150: `pointInWater` for world_1's one `WaterBlock` (position -112 -592 -6.7925, scale 512 512 50, so the surface is at
// 43.2075 and the fluid covers x -112..400, y -592..-80 in world coordinates).
import { describe, expect, test } from 'bun:test';

import { WORLD_1_WATER } from '../render-kit/world/world-environment.ts';
import { createWaterVolume } from './water-volume.ts';

const water = createWaterVolume(WORLD_1_WATER);

describe('the water volume', () => {
  test('the surface is the block position plus its height', () => {
    expect(water.surfaceZ).toBeCloseTo(-6.7925 + 50, 9);
  });

  test('a point under the surface inside the footprint is in water; above it or beside it is not', () => {
    expect(water.contains(0, -300, 40)).toBe(true);
    expect(water.contains(0, -300, water.surfaceZ)).toBe(true);
    expect(water.contains(0, -300, water.surfaceZ + 0.01)).toBe(false);
    expect(water.contains(-120, -300, 0)).toBe(false);
    expect(water.contains(0, -70, 0)).toBe(false);
  });

  test('a segment that crosses the surface plane inside the footprint has a crossing, others none', () => {
    const out: [number, number, number] = [0, 0, 0];

    expect(water.surfaceCrossing([0, -300, 50], [10, -300, 30], out)).toBe(
      true
    );
    expect(out[0]).toBeCloseTo(3.396_25, 4);
    expect(out[2]).toBeCloseTo(water.surfaceZ, 9);
    expect(water.surfaceCrossing([0, -300, 50], [10, -300, 45], out)).toBe(
      false
    );
    expect(water.surfaceCrossing([-500, -300, 50], [-490, -300, 30], out)).toBe(
      false
    );
  });
});

describe('the water volume of a map with several blocks or none (T-224)', () => {
  const far = {
    position: [1000, 1000, 0] as const,
    scale: [100, 100, 20] as const
  };

  test('a point is in water when any block holds it', () => {
    const volume = createWaterVolume([WORLD_1_WATER, far]);

    expect(volume.contains(0, -300, 40)).toBe(true);
    expect(volume.contains(-120, -300, 0)).toBe(false);
    expect(volume.surfaceZ).toBeCloseTo(-6.7925 + 50, 9);
  });

  test('a map with no WaterBlock has no water', () => {
    const volume = createWaterVolume([]);
    const out: [number, number, number] = [0, 0, 0];

    expect(volume.contains(0, -300, -1000)).toBe(false);
    expect(volume.surfaceCrossing([0, -300, 50], [10, -300, 30], out)).toBe(
      false
    );
    expect(volume.surfaceZ).toBe(Number.NEGATIVE_INFINITY);
  });

  test('a single placement and a one-element list agree', () => {
    const single = createWaterVolume(WORLD_1_WATER);
    const listed = createWaterVolume([WORLD_1_WATER]);

    expect(listed.contains(0, -300, 40)).toBe(single.contains(0, -300, 40));
    expect(listed.surfaceZ).toBe(single.surfaceZ);
  });
});
