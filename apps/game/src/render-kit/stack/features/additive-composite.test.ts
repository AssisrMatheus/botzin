import { describe, expect, test } from 'bun:test';

import {
  CORE_SPAN,
  modernAdditiveComposite,
  NUMBER_OPS,
  type Rgb
} from './additive-composite.ts';

/** The sRGB encode of one linear channel. */
const encode = (value: number) =>
  value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;

/** The sRGB decode of one encoded channel. */
const decode = (value: number) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

/** The original's framebuffer add on linear values: `L(min(1, E(scene) + S))` per channel (ADR 0022). */
const classicAdd = (scene: Rgb, sum: Rgb): Rgb => {
  /** One channel of the add. */
  const add = (s: number, p: number) =>
    decode(Math.min(1, encode(Math.min(1, s)) + p));

  return [add(scene[0], sum[0]), add(scene[1], sum[1]), add(scene[2], sum[2])];
};

/** Runs the composite on plain numbers. */
const composite = (scene: Rgb, sum: Rgb, lift = 1.5) =>
  modernAdditiveComposite(NUMBER_OPS, scene, sum, lift);

// spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
describe('Modern additive composite (T-517 Part G)', () => {
  test('leaves the scene unclamped: a value above 1 survives to the tone curve', () => {
    const bright: Rgb = [3.5, 1.8, 0.4];

    expect(composite(bright, [0, 0, 0])).toEqual(bright);

    // Under a thin particle the channels already over 1 keep their value; the others gain the particle's light.
    const lit = composite(bright, [0.1, 0.1, 0.1]);

    expect(lit[0]).toBeCloseTo(3.5, 12);
    expect(lit[1]).toBeCloseTo(1.8, 12);
    expect(lit[2]).toBeGreaterThan(0.4);
  });

  test("adds the light the original's per-channel clip gives the particles over a displayable scene", () => {
    for (const [scene, sum] of [
      [
        [0.05, 0.1, 0.2],
        [0.3, 0.4, 0.9]
      ],
      [
        [0.4, 0.3, 0.2],
        [0.9, 0.5, 0.1]
      ],
      [
        [0.2, 0.2, 0.2],
        [0.5, 0.6, 2.4]
      ]
    ] as const) {
      const expected = classicAdd(scene, sum);
      const actual = composite(scene, sum, 0);

      for (let i = 0; i < 3; i += 1) {
        expect(actual[i]).toBeCloseTo(expected[i] ?? Number.NaN, 12);
      }
    }
  });

  test('a dense blue stack turns white where every channel clips, not lavender', () => {
    // A held bolt trail: ~1,000 stacked blue sprites, encoded sum far past 1 on every channel.
    const core = composite([0.3, 0.25, 0.2], [4, 5, 12], 0);

    expect(core[0]).toBeCloseTo(1, 12);
    expect(core[1]).toBeCloseTo(1, 12);
    expect(core[2]).toBeCloseTo(1, 12);
  });

  test('lifts only the white core, by the lever, and only once every channel is past 1 + CORE_SPAN', () => {
    const scene: Rgb = [0.2, 0.2, 0.2];

    // A coloured edge: blue clips, red does not: no lift.
    const edge = composite(scene, [0.3, 0.6, 2], 1.5);
    const edgeNoLift = composite(scene, [0.3, 0.6, 2], 0);

    expect(edge).toEqual(edgeNoLift);

    const full = composite(scene, [1 + CORE_SPAN, 2, 3], 1.5);

    expect(full[0]).toBeCloseTo(2.5, 12);
    expect(full[1]).toBeCloseTo(2.5, 12);
    expect(full[2]).toBeCloseTo(2.5, 12);
  });
});
