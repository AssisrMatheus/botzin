// T-462: the volumetrics' pure maths and level reading. The integrator is the kernel's sum (`fog-volume.ts` integrate)
// on the CPU; its oracle is volumetrics.md "Oracle additions" 1.
// spec: docs/modern-rendering/volumetrics.md#oracle-additions
import { describe, expect, test } from 'bun:test';

import { evaluateMarch, henyeyGreenstein } from '../../world-fog-layers.ts';
import {
  evaluateVolumeLit,
  integrateColumn,
  lampFalloff,
  lookupW,
  NO_VOLUMETRICS,
  sliceDistance,
  sliceOf,
  type VolumeCell,
  volumetricsSetupOf
} from './volumetric-params.ts';

/** The analytic in-scatter of a constant medium to distance `z`: `colour x ( 1 - e^( -sigma z ) )`. */
const analytic = (colour: number, sigma: number, z: number) =>
  colour * (1 - Math.exp(-sigma * z));

describe('the integrator (volumetrics.md oracle 1)', () => {
  for (const slices of [16, 128]) {
    test(`a constant medium at ${String(slices)} slices: T within 0.5 %, in-scatter within 1 % of the integral`, () => {
      const range = 800;
      const sigma = 0.004;
      const colour: [number, number, number] = [0.6, 0.5, 0.4];
      const cells: VolumeCell[] = Array.from({ length: slices }, () => ({
        colour,
        sigma
      }));
      const out = integrateColumn(cells, range);

      out.forEach((cell, index) => {
        const z = sliceDistance(index + 1, slices, range);
        const transmittance = Math.exp(-sigma * z);

        expect(Math.abs(1 - cell.opacity - transmittance)).toBeLessThanOrEqual(
          0.005 * transmittance
        );
        for (let channel = 0; channel < 3; channel += 1) {
          const expected = analytic(colour[channel] ?? 0, sigma, z);

          expect(
            Math.abs((cell.light[channel] ?? 0) - expected)
          ).toBeLessThanOrEqual(0.01 * expected + 1e-9);
        }
      });
    });
  }

  test('an empty medium stays clear', () => {
    const out = integrateColumn(
      Array.from({ length: 8 }, () => ({
        colour: [1, 1, 1] as const,
        sigma: 0
      })),
      500
    );

    expect(out.every((cell) => cell.opacity === 0 && cell.light[0] === 0)).toBe(
      true
    );
  });
});

describe('cubic slices', () => {
  test('the slice of a slice distance is the slice', () => {
    for (const s of [0, 1, 7.5, 32, 64]) {
      expect(sliceOf(sliceDistance(s, 64, 1000), 64, 1000)).toBeCloseTo(s, 9);
    }
  });

  test('the lookup reads the far end of a slice at its texel centre, clamped to the grid', () => {
    expect(lookupW(sliceDistance(10, 64, 1000), 64, 1000)).toBeCloseTo(
      9.5 / 64,
      9
    );
    expect(lookupW(0, 64, 1000)).toBeCloseTo(0.5 / 64, 9);
    expect(lookupW(5000, 64, 1000)).toBeCloseTo(63.5 / 64, 9);
  });
});

describe('the level parameters (quality-tiers.md "Volumetrics")', () => {
  /** The parameters of a Modern layer level with `extra` on top. */
  const level = (evaluator: string, extra: Record<string, unknown>) => ({
    'fog.evaluator': evaluator,
    'fog.maxLayers': 4,
    'fog.model': 'layers',
    ...extra
  });

  test('Classic and the closed form build nothing', () => {
    expect(volumetricsSetupOf({ 'fog.model': 'original' })).toEqual(
      NO_VOLUMETRICS
    );
    expect(
      volumetricsSetupOf(level('closed-form', {})).shadowMapSize
    ).toBeNull();
    expect(volumetricsSetupOf(level('closed-form', {})).grid).toBeNull();
  });

  test('medium: the screen march over a 512 shadow map', () => {
    const setup = volumetricsSetupOf(
      level('march', {
        'shafts.kind': 'march',
        'shafts.scale': 0.25,
        'shafts.steps': 16,
        'volumetricShadow.mapSize': 512
      })
    );

    expect(setup).toMatchObject({
      grid: null,
      shadowMapSize: 512,
      shafts: 'march',
      shaftScale: 0.25,
      shaftSteps: 16
    });
  });

  test('high: the volume carries the shafts', () => {
    const setup = volumetricsSetupOf(
      level('volume', {
        'fog.volumeGrid': [96, 54, 64],
        'fog.volumeHistory': 0.9,
        'shafts.kind': 'volume',
        'volumetricShadow.mapSize': 1024
      })
    );

    expect(setup).toMatchObject({
      grid: [96, 54, 64],
      history: 0.9,
      layers: 4,
      shadowMapSize: 1024,
      shafts: 'volume'
    });
  });

  test('no volume without a grid: volume shafts are not built', () => {
    const setup = volumetricsSetupOf(
      level('volume', {
        'shafts.kind': 'volume',
        'volumetricShadow.mapSize': 1024
      })
    );

    expect(setup.grid).toBeNull();
    expect(setup.shafts).toBeNull();
    expect(setup.shadowMapSize).toBeNull();
  });

  // spec: docs/modern-rendering/fog.md#ground-fog
  test('ground fog turns on from medium and disturbance from high, never on classic or low', () => {
    expect(
      volumetricsSetupOf({
        'fog.groundFog': true,
        'fog.groundFogDisturbance': true,
        'fog.model': 'original'
      })
    ).toEqual(NO_VOLUMETRICS);
    expect(
      volumetricsSetupOf(
        level('closed-form', {
          'fog.groundFog': false,
          'fog.groundFogDisturbance': false
        })
      )
    ).toMatchObject({ groundFog: false, groundFogDisturbance: false });
    expect(
      volumetricsSetupOf(
        level('march', {
          'fog.groundFog': true,
          'fog.groundFogDisturbance': false
        })
      )
    ).toMatchObject({ groundFog: true, groundFogDisturbance: false });
    expect(
      volumetricsSetupOf(
        level('volume', {
          'fog.groundFog': true,
          'fog.groundFogDisturbance': true,
          'fog.volumeGrid': [96, 54, 64]
        })
      )
    ).toMatchObject({ groundFog: true, groundFogDisturbance: true });
  });
});

describe('lamps', () => {
  test("the falloff is r187's windowed one at the local lights' decay", () => {
    expect(lampFalloff(2, 0, 2)).toBeCloseTo(0.25, 12);
    expect(lampFalloff(2, 4, 2)).toBeCloseTo(0.25 * (1 - 1 / 16) ** 2, 12);
    expect(lampFalloff(2, 0, 1)).toBeCloseTo(0.5, 12);
    expect(lampFalloff(5, 4, 1)).toBe(0);
    expect(lampFalloff(0, 4, 2)).toBeCloseTo(100, 12);
  });
});

describe('the lit volume reference (the fog scene, high and ultra)', () => {
  const layer = {
    ambient: [0.4, 0.45, 0.5] as const,
    anisotropy: 0.6,
    ceiling: 0,
    ceilingFalloff: 0,
    density: 0.004,
    floor: 0,
    floorFalloff: 0,
    growth: 0,
    relativeToCamera: false,
    start: 0,
    sunTint: [1, 0.9, 0.8] as const,
    sunWeight: 0.25
  };
  const sun = { color: [1.2, 1.1, 1] as const, direction: [0, 0, -1] as const };
  const eye = [0, 10, 0] as const;
  const d = [0, 0, -1] as const;

  test('with no beam it is the per-fragment march', () => {
    const lit = evaluateVolumeLit(
      [layer],
      eye,
      d,
      300,
      800,
      sun,
      { anisotropy: 0.8, scatter: 0 },
      256
    );
    const march = evaluateMarch([layer], eye, d, 300, 800, sun, 256);

    expect(lit.transmittance).toBeCloseTo(march.transmittance, 6);
    for (let c = 0; c < 3; c += 1)
      expect(lit.inscatter[c] ?? 0).toBeCloseTo(march.inscatter[c] ?? 0, 6);
  });

  test('the beam adds its lobe times 1 - T toward the sun, in a constant medium', () => {
    const base = evaluateVolumeLit(
      [layer],
      eye,
      d,
      300,
      800,
      sun,
      { anisotropy: 0.8, scatter: 0 },
      256
    );
    const beam = evaluateVolumeLit(
      [layer],
      eye,
      d,
      300,
      800,
      sun,
      { anisotropy: 0.8, scatter: 0.5 },
      256
    );
    const lobe = 0.25 * henyeyGreenstein(1, 0.8) * 0.5;

    for (let c = 0; c < 3; c += 1) {
      const expected =
        lobe *
        (layer.sunTint[c] ?? 0) *
        (sun.color[c] ?? 0) *
        (1 - base.transmittance);

      expect((beam.inscatter[c] ?? 0) - (base.inscatter[c] ?? 0)).toBeCloseTo(
        expected,
        6
      );
    }
  });
});
