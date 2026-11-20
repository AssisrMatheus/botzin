// spec: docs/modern-rendering/time-of-day-weather.md#15-fog-follows-the-sky-anchored-to-the-mission
import { describe, expect, test } from 'bun:test';

import { horizonTint } from './features/clouds/sky-time-math.ts';
import { seedFogLook, tintFogLook } from './world-fog-layers.ts';
import { createModernFog } from './world-fog-modern.ts';

/** world_1's sky as the seed reads it. */
const SKY = {
  fogColor: [0.82, 0.82, 0.82] as const,
  fogDistance: 300,
  visibleDistance: 500
};

describe('the sky-to-fog hook (T-460)', () => {
  test("a tint of 1 leaves the look exactly the mission's", () => {
    const look = seedFogLook(SKY);

    expect(tintFogLook(look, [1, 1, 1])).toBe(look);
  });

  test("a dusk tint warms the layers' base colour and leaves the underwater medium alone", () => {
    const look = seedFogLook(SKY);
    const dusk = tintFogLook(look, [1.2, 0.8, 0.5]);
    const before = look.layers[0]?.ambient ?? [0, 0, 0];
    const after = dusk.layers[0]?.ambient ?? [0, 0, 0];

    expect(after[0]).toBeCloseTo(before[0] * 1.2, 12);
    expect(after[2]).toBeCloseTo(before[2] * 0.5, 12);
    expect(dusk.underwater).toBe(look.underwater);
  });

  test("the fog's uniforms follow the tint, and the mission's tint puts them back", () => {
    const fog = createModernFog(SKY);
    const seeded = fog.look().layers[0]?.ambient;

    fog.setSkyTint([1.5, 1, 0.5]);
    expect(fog.look().layers[0]?.ambient[0]).toBeCloseTo(
      (seeded?.[0] ?? 0) * 1.5,
      12
    );
    fog.setSkyTint([1, 1, 1]);
    expect(fog.look().layers[0]?.ambient).toEqual(seeded);
  });

  test("the horizon tint is 1 at the mission's horizon and clamped", () => {
    expect(horizonTint([0.6, 0.6, 0.6], [0.6, 0.6, 0.6])).toEqual([1, 1, 1]);
    expect(horizonTint([10, 0.3, 0], [1, 0.6, 0.5])).toEqual([4, 0.5, 0]);
  });
});
