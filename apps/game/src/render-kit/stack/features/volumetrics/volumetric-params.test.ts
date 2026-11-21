// T-462: the volumetrics' pure maths and level reading. The integrator is the kernel's sum (`fog-volume.ts` integrate)
// on the CPU; its oracle is volumetrics.md "Oracle additions" 1.
// spec: docs/modern-rendering/volumetrics.md#oracle-additions
import { describe, expect, test } from 'bun:test';

import {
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
});

describe('lamps', () => {
  test("the falloff is r187's windowed inverse square with decay 2", () => {
    expect(lampFalloff(2, 0)).toBeCloseTo(0.25, 12);
    expect(lampFalloff(2, 4)).toBeCloseTo(0.25 * (1 - 1 / 16) ** 2, 12);
    expect(lampFalloff(5, 4)).toBe(0);
    expect(lampFalloff(0, 4)).toBeCloseTo(100, 12);
  });
});
