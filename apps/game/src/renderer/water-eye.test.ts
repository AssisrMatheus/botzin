// T-184: the eye under the water against `fluidQuadTree.cc:165-184` and `:845-887` and `game.cc:803`.
import { describe, expect, test } from 'bun:test';

import { WORLD_1_WATER } from '../render-kit/world/world-environment.ts';
import {
  applyFilter,
  createEyeTest,
  LAVA_FILTER,
  surfaceAtEye,
  UNDERWATER_FILTER,
  warpedHeight
} from './water-eye.ts';

const eye = createEyeTest({
  position: WORLD_1_WATER.position,
  scale: WORLD_1_WATER.scale,
  waveFactor: WORLD_1_WATER.waveMagnitude * 0.25
});
const SURFACE = -6.7925 + 50;

describe('EyeSubmerged', () => {
  test('the surface at the eye is the flat height plus the two sines times the wave factor', () => {
    expect(surfaceAtEye(0, -300, 0, SURFACE, 0.25)).toBeCloseTo(
      SURFACE + (Math.sin(1024 * 0.05) + Math.sin(724 * 0.05)) * 0.25,
      9
    );
  });

  test('under the wavy surface inside the footprint is submerged; over it or beside the block is not', () => {
    const top = eye.heightAt(0, -300, 3);

    expect(eye.submerged(0, -300, top - 0.01, 3)).toBe(true);
    expect(eye.submerged(0, -300, top + 0.01, 3)).toBe(false);
    expect(eye.submerged(0, -300, 20, 3)).toBe(true);
    expect(eye.submerged(-200, -300, 20, 3)).toBe(false);
    expect(eye.submerged(0, 0, 20, 3)).toBe(false);
  });
});

describe('the surface near the eye (SetupVert)', () => {
  test('at 32 units nothing moves for an 8-unit terrain square (bin:0x60a682..0x60a6ca)', () => {
    expect(warpedHeight(43, 32, 40, true, 8)).toBe(43);
  });

  test('an eye above the surface holds a vertex that would rise over it a quarter metre under the eye', () => {
    expect(warpedHeight(43, 4, 43.1, true)).toBeCloseTo(42.85, 9);
    // A vertex already lower than that stays.
    expect(warpedHeight(42, 4, 43.1, true)).toBe(42);
  });

  test('an eye below the surface holds a vertex that would sink under it a quarter metre over the eye', () => {
    expect(warpedHeight(43, 4, 42.5, false)).toBe(43);
    expect(warpedHeight(42.4, 4, 42.5, false)).toBeCloseTo(42.75, 9);
  });

  test('between 16 and 32 units the vertex blends by (32 - distance) / 16', () => {
    // Eye above at 43.1: warp 42.85; vertex at 43.2; distance 24 gives factor 0.5 (bin:0x6050d0).
    expect(warpedHeight(43.2, 24, 43.1, true, 8)).toBeCloseTo(43.025, 9);
    expect(warpedHeight(43.2, 16, 43.1, true, 8)).toBeCloseTo(42.85, 9);
    expect(warpedHeight(43.2, 32, 43.1, true, 8)).toBe(43.2);
    expect(warpedHeight(43.2, 12, 43.1, true, 4)).toBeCloseTo(43.025, 9);
  });
});

describe('the camera filter', () => {
  test('is (0.2, 0.6, 0.6) at alpha 0.6 in water and (1, 0, 0) at 0.6 in lava (bin:0x484819, 0x484854)', () => {
    expect([...UNDERWATER_FILTER]).toEqual([0.2, 0.6, 0.6, 0.6]);
    expect([...LAVA_FILTER]).toEqual([1, 0, 0, 0.6]);
  });

  test('the constants are the binary floats 0.2f and 0.6f (bin:0x721f8c = 0x3e4ccccd, bin:0x71c604 = 0x3f19999a)', () => {
    /** The float a 32-bit pattern holds. */
    const float = (bits: number) => {
      const view = new DataView(new ArrayBuffer(4));

      view.setUint32(0, bits);

      return view.getFloat32(0);
    };

    expect(Math.fround(0.2)).toBe(float(0x3e4ccccd));
    expect(Math.fround(0.6)).toBe(float(0x3f19999a));
  });

  // The port's `ruins-near` frame (T-232, one 0.3 quad; `work/t-232/frames/ruins-near.png`) against the original's
  // (`work/t-229/Islands/frames/ruins-near.png`), 5 x 5 means at (row, column). Unfiltered colour `S = (port - 0.3 C) / 0.7`.
  const points = [
    { name: 'T1 (520, 100)', orig: [61, 113, 110], port: [67, 84, 76] },
    { name: 'T2 (600, 180)', orig: [68, 118, 112], port: [83, 94, 82] },
    { name: 'W1 (500, 700)', orig: [57, 111, 107], port: [58, 79, 70] },
    { name: 'K1 (520, 820)', orig: [133, 194, 158], port: [192, 224, 166] },
    { name: 'K2 (450, 850)', orig: [133, 194, 172], port: [192, 224, 188] }
  ] as const;

  test('one 0.6 quad over the unfiltered colour gives the original pixels of ruins-near within 3', () => {
    for (const { name, orig, port } of points) {
      const base = port.map(
        (value, channel) =>
          (value - (UNDERWATER_FILTER[channel] as number) * 255 * 0.3) / 0.7
      ) as [number, number, number];
      const out = applyFilter(base, UNDERWATER_FILTER);
      const worst = Math.max(
        ...out.map((value, channel) =>
          Math.abs(value - (orig[channel] as number))
        )
      );

      expect(worst, name).toBeLessThanOrEqual(3);
    }
  });

  test('the old 0.3 quad (the port as it was) misses the same pixels by more than 20 somewhere', () => {
    const [t1] = points;
    const base = t1.port.map(
      (value, channel) =>
        (value - (UNDERWATER_FILTER[channel] as number) * 255 * 0.3) / 0.7
    ) as [number, number, number];

    expect(
      Math.abs(applyFilter(base, [0.2, 0.6, 0.6, 0.3])[1] - t1.orig[1])
    ).toBeGreaterThan(20);
  });

  test('applyFilter is dst (1 - a) + colour a on bytes, and the lava quad pulls toward red', () => {
    expect(applyFilter([100, 100, 100], [0, 0, 0, 0.5])).toEqual([50, 50, 50]);
    const [r, g, b] = applyFilter([100, 100, 100], LAVA_FILTER);

    expect(r).toBeCloseTo(100 * 0.4 + 255 * 0.6, 9);
    expect(g).toBeCloseTo(40, 9);
    expect(b).toBeCloseTo(40, 9);
  });
});

describe('the underside of the surface depends on the wave phase (T-253)', () => {
  // Islands `ruins-near` (`work/t-229/Islands/frames/cameras.json`): eye (-143.5809, 315.4612, 239.7728), block surface
  // z = -559.4 + 800 = 240.6, `waveMagnitude 2` (factor 0.5). The original's shot time is not recorded (T-246), so the
  // water phase is the one capture input left free. `work/t-253/sweep*/`: the port's `ruins-near` frame passes the cell rule
  // everywhere (0 of 147 cells failing, including the 7 underside cells) only for fed times of 8.74 to 8.87 s; at the
  // default fed 6.314 s, 7 cells fail. The binary's single-texture path is stock (`fluid::Render` `bin:0x607e20`).
  const EYE = [-143.5809, 315.4612, 239.7728] as const;
  /** The surface height over the eye at `seconds`. */
  const surfaceAt = (seconds: number) =>
    surfaceAtEye(EYE[0], EYE[1], seconds, 240.6, 0.5);

  test('at the fitted phase the surface is 1.29 above the eye, inside the 0.9 to 1.9 the original waterline needs (T-246)', () => {
    const above = surfaceAt(8.81) - EYE[2];

    expect(above).toBeCloseTo(1.287, 2);
    expect(above).toBeGreaterThan(0.9);
    expect(above).toBeLessThan(1.9);
  });

  test('at the default capture phase it is 0.43 above the eye (the waterline then sits near y 340, T-246)', () => {
    expect(surfaceAt(6.314) - EYE[2]).toBeCloseTo(0.433, 2);
  });
});
