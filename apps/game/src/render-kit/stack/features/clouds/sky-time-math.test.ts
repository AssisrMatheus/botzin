// spec: docs/modern-rendering/time-of-day-weather.md#13-sun-colour-per-altitude-anchored-to-the-missions-sun
import { describe, expect, test } from 'bun:test';

import {
  anchoredAmbient,
  anchoredSunColour,
  librarySunAngles,
  sameDirection,
  sunDiscVisible,
  transmittanceToSun
} from './sky-time-math.ts';

/** sin of an elevation in degrees. */
const sine = (degrees: number) => Math.sin((degrees * Math.PI) / 180);

describe('transmittance toward the sun (ADR 0025 R1; time-of-day-weather.md 1.3 table)', () => {
  const rows: readonly (readonly [
    number,
    number,
    readonly [number, number, number]
  ])[] = [
    [25, 0, [0.884, 0.746, 0.578]],
    [25, 1.5, [0.902, 0.778, 0.636]],
    [25, 2.1, [0.908, 0.789, 0.657]],
    [5, 0, [0.584, 0.286, 0.086]],
    [5, 1.5, [0.643, 0.346, 0.132]],
    [0, 0, [0.123, 0.012, 0]],
    [0, 2.1, [0.248, 0.04, 0.001]],
    [-1, 1.5, [0.068, 0.004, 0]]
  ];

  for (const [elevation, height, expected] of rows) {
    test(`${String(elevation)} degrees at ${String(height)} km`, () => {
      const got = transmittanceToSun(height, sine(elevation));

      for (let channel = 0; channel < 3; channel += 1) {
        expect(
          Math.abs((got[channel] ?? 0) - (expected[channel] ?? 0))
        ).toBeLessThan(0.0015);
      }
    });
  }

  test('the planet hides the sun from the ground below the horizon', () => {
    expect(transmittanceToSun(0, sine(-1))).toEqual([0, 0, 0]);
    expect(transmittanceToSun(1.5, sine(-1.3))).toEqual([0, 0, 0]);
  });
});

describe('anchoring to the mission (time-of-day-weather.md 1.3, 2.3)', () => {
  const mission = [0.7, 0.7, 0.6] as const;
  const mu0 = sine(25);

  test("the ground's sun at the mission's sun is the mission's colour", () => {
    const colour = anchoredSunColour(mission, mu0, 0, mu0);

    for (let channel = 0; channel < 3; channel += 1) {
      expect(colour[channel]).toBeCloseTo(mission[channel] ?? 0, 12);
    }
  });

  test("world_1's cloud base is 1.020, 1.043, 1.100 times the mission's colour", () => {
    const colour = anchoredSunColour(mission, mu0, 1.5, mu0);

    expect(colour[0] / mission[0]).toBeCloseTo(1.02, 2);
    expect(colour[1] / mission[1]).toBeCloseTo(1.043, 2);
    expect(colour[2] / mission[2]).toBeCloseTo(1.1, 2);
  });

  test('a dusk sun reddens: R/B rises', () => {
    const noon = anchoredSunColour(mission, mu0, 1.5, sine(60));
    const dusk = anchoredSunColour(mission, mu0, 1.5, sine(2));

    expect(dusk[0] / dusk[2]).toBeGreaterThan(2 * (noon[0] / noon[2]));
  });

  test("the ambient's three directions average to the mission's ambient at the mission's sun", () => {
    const ambient = [0.3, 0.3, 0.25] as const;
    const split = anchoredAmbient(ambient, mu0, mu0);

    for (let channel = 0; channel < 3; channel += 1) {
      const mean =
        ((split.up[channel] ?? 0) +
          (split.side[channel] ?? 0) +
          (split.down[channel] ?? 0)) /
        3;

      expect(mean).toBeCloseTo(ambient[channel] ?? 0, 12);
    }

    expect(split.up[2]).toBeGreaterThan(split.down[2]);
  });

  test('the disc is whole above the horizon and gone below it', () => {
    expect(sunDiscVisible(0.1)).toBe(1);
    expect(sunDiscVisible(-0.1)).toBe(0);
    expect(sunDiscVisible(0)).toBeCloseTo(0.5, 12);
  });
});

describe("the library sun's raw angles (ADR 0025 R8)", () => {
  test('setFromSphericalCoords( 1, 90 - elevation, azimuth ) gives back the toward-sun vector', () => {
    for (const toSun of [
      [0.3, 0.5, -0.8],
      [-0.7, 0.2, 0.1],
      [0, 1, 0.0001],
      [0.5, -0.05, 0.5]
    ] as const) {
      const length = Math.hypot(...toSun);
      const { azimuth, elevation } = librarySunAngles(toSun);
      const phi = ((90 - elevation) * Math.PI) / 180;
      const theta = (azimuth * Math.PI) / 180;
      // three.js `Vector3.setFromSphericalCoords( radius, phi, theta )`.
      const back = [
        Math.sin(phi) * Math.sin(theta),
        Math.cos(phi),
        Math.sin(phi) * Math.cos(theta)
      ];

      for (let axis = 0; axis < 3; axis += 1) {
        expect(back[axis]).toBeCloseTo((toSun[axis] ?? 0) / length, 9);
      }
    }
  });
});

// spec: docs/modern-rendering/time-of-day-weather.md#15-fog-follows-the-sky-anchored-to-the-mission
describe('the mission sun matched within an ulp (T-460 fix: the sky-to-fog tint stays exactly 1)', () => {
  test('the swamp sink sun, normalised again, is the mission sun', () => {
    // Measured on the swamp sink: the scene's sun and the mission's differ in the last bit of z.
    expect(
      sameDirection(
        [-1.2060416625018979e-16, 0.1736481776669303, -0.9848077530122082],
        [-1.2060416625018979e-16, 0.1736481776669303, -0.9848077530122081]
      )
    ).toBe(true);
  });

  test('a lever-moved sun is not', () => {
    expect(sameDirection([0, 0.18, -0.98], [0, 0.17, -0.98])).toBe(false);
  });
});
