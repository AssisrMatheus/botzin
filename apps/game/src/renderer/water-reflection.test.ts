import { describe, expect, test } from 'bun:test';

import {
  type ReflectionMath,
  waterEnvironmentVertex,
  waterSpecularVertex
} from './water-reflection.ts';

/** Numeric backend for the expressions used by the material's TSL backend. */
const numeric: ReflectionMath<number> = {
  /** Adds scalars. */
  add: (a, b) => a + b,
  /** Clamps a scalar. */
  clamp: (x, low, high) => Math.min(high, Math.max(low, x)),
  cos: Math.cos,
  /** Divides scalars. */
  div: (a, b) => a / b,
  /** Represents a constant. */
  literal: (value) => value,
  /** Clamps below zero. */
  maxZero: (x) => Math.max(x, 0),
  /** Multiplies scalars. */
  mul: (a, b) => a * b,
  pow: Math.pow,
  sin: Math.sin,
  sqrt: Math.sqrt,
  /** Subtracts scalars. */
  sub: (a, b) => a - b
};

describe('water reflection vertex colours', () => {
  // iceland.mis:496-501: colour 1 1 1 1, power 6, intensity 0.4; no specularMaskTex,
  // envMapOverTexture or envMapUnderTexture. bin:0x6088f8..0x60891f and 0x608082..0x6080b2 bind 0.
  const colour = [1, 1, 1, 1] as const;
  const power = 6;
  const intensity = 0.4;

  test('specular normalises eye and sun, uses the vertical half-vector, and scales RGBA', () => {
    // bin:0x607bd0..0x607d8e; eye, vertex and sun are Torque coordinates.
    const eye = [0, -1, 0] as const;
    const vertex = [0, 0, 0] as const;
    const sunDirection = [0, 0, -2] as const;
    const result = waterSpecularVertex(
      eye,
      vertex,
      sunDirection,
      2,
      colour,
      power,
      numeric
    );

    for (const channel of result) expect(channel).toBeCloseTo(0.125, 12);
    expect(
      waterSpecularVertex(
        [0, 0, 5],
        vertex,
        sunDirection,
        2,
        colour,
        power,
        numeric
      )
    ).toEqual(colour);
    // iceland.mis:50-51: sun azimuth 20°, elevation 15°; bin:0x607bd0 reads its direction.
    const azimuth = (20 * Math.PI) / 180;
    const elevation = (15 * Math.PI) / 180;
    const icelandSun = [
      -Math.cos(elevation) * Math.sin(azimuth),
      -Math.cos(elevation) * Math.cos(azimuth),
      -Math.sin(elevation)
    ] as const;
    const iceland = waterSpecularVertex(
      [0, 0, 1],
      vertex,
      icelandSun,
      2,
      colour,
      power,
      numeric
    );

    for (const channel of iceland)
      expect(channel).toBeCloseTo(((1 + Math.sin(elevation)) / 2) ** 3, 12);
  });

  test('environment uses fluid coordinates and phase for the alpha, with white RGB', () => {
    // bin:0x605331..0x6053d4: X/150, Y/150, phase, 0.15, 0.5, intensity.
    const phase = 0;
    const result = waterEnvironmentVertex(0, 0, phase, intensity, numeric);

    expect(result.slice(0, 3)).toEqual([1, 1, 1]);
    expect(result[3]).toBeCloseTo(0.26, 12);
    expect(
      waterEnvironmentVertex(0, Math.PI * 75, phase, intensity, numeric)[3]
    ).toBeCloseTo(0.32, 12);
  });
});
