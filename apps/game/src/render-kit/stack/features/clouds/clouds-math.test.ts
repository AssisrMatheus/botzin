// spec: docs/modern-rendering/clouds.md#low
import { describe, expect, test } from 'bun:test';

import {
  banFog,
  bayer4,
  cirrusAlpha,
  CLOUD_SHAPE,
  cloudColumn,
  type CloudMap,
  coverFraction,
  type Drift,
  easeWindInto,
  groundShadow,
  heightProfile,
  hemiOctDecode,
  hemiOctEncode,
  henyeyGreenstein,
  integrateStep,
  MEDIUM_PROFILE_SHARE,
  mediumColumnHeight,
  mediumDensity,
  parallaxAngle,
  pcg3d,
  rayPlane,
  rayShell,
  shadowOffset,
  SLAB_SHARE_START,
  slabShare,
  sunOpticalDepth,
  sunScatter,
  tilingNoise,
  twoPhase,
  windTargetInto
} from './clouds-math.ts';

describe('the cloud map (clouds.md section 3)', () => {
  test('pcg3d wraps like u32 arithmetic', () => {
    const [a, b, c] = pcg3d(1, 2, 3);

    for (const lane of [a, b, c]) {
      expect(Number.isInteger(lane)).toBe(true);
      expect(lane).toBeGreaterThanOrEqual(0);
      expect(lane).toBeLessThan(2 ** 32);
    }

    expect(pcg3d(1, 2, 3)).toEqual([a, b, c]);
  });

  test('the noise and the column tile across one period', () => {
    for (const [x, y] of [
      [0.13, 0.71],
      [2.5, 3.25],
      [0.999, 0.001]
    ] as const) {
      expect(
        Math.abs(tilingNoise(x, y, 4, 7) - tilingNoise(x + 4, y - 4, 4, 7))
      ).toBeLessThan(1e-9);
    }

    const shape = { ...CLOUD_SHAPE, coverage: 0.45 };
    const here = cloudColumn(0.2, 0.3, shape);
    const there = cloudColumn(1.2, -0.7, shape);

    expect(Math.abs(here.density - there.density)).toBeLessThan(1e-9);
    expect(here.thickness).toBeCloseTo(Math.sqrt(here.density), 12);
  });

  test('more coverage covers more of the sky, none covers nothing', () => {
    const none = coverFraction({ ...CLOUD_SHAPE, coverage: 0 }, 0.01, 600, 48);
    const some = coverFraction(
      { ...CLOUD_SHAPE, coverage: 0.45 },
      0.01,
      600,
      48
    );
    const most = coverFraction(
      { ...CLOUD_SHAPE, coverage: 0.8 },
      0.01,
      600,
      48
    );

    expect(none).toBe(0);
    expect(some).toBeGreaterThan(0);
    expect(most).toBeGreaterThan(some);
  });

  test('a uniform slab gives the closed form of the sun depth and exp(-3) above mid-column', () => {
    const size = 8;
    const data = new Float32Array(size * size * 4);

    for (let index = 0; index < size * size; index += 1) {
      data[index * 4] = 1;
      data[index * 4 + 1] = 1;
    }

    const map: CloudMap = { data, size };
    const elevation = (25 * Math.PI) / 180;
    const { ambient, depth } = sunOpticalDepth(map, 0.5, 0.5, {
      sigma: 0.01,
      steps: 32,
      thicknessMetres: 600,
      tileMetres: 8192,
      toSun: [Math.cos(elevation), Math.sin(elevation), 0]
    });
    // sigma x ( T / 2 - 0.025 T ) / sin( e ): the soft edge removes the top 0.025 T (clouds.md section 3).
    const closed = (0.01 * (300 - 15)) / Math.sin(elevation);

    expect(Math.abs(depth - closed) / closed).toBeLessThan(0.01);
    expect(ambient).toBeCloseTo(Math.exp(-3), 6);
  });
});

describe('the lighting terms (clouds.md section 4)', () => {
  test('the phase is normalised to 1 for an isotropic medium and peaks toward the sun', () => {
    expect(henyeyGreenstein(0.3, 0)).toBeCloseTo(1, 12);
    expect(henyeyGreenstein(1, 0.7)).toBeGreaterThan(henyeyGreenstein(-1, 0.7));
  });

  test('two octaves lift a 90-degree view through depth 3 (clouds.md: 0.030 to 0.125)', () => {
    const phase = { g0: 0.7, g1: -0.2, w: 0.5 };

    expect(sunScatter(3, 0, phase, 1)).toBeCloseTo(0.0295, 3);
    expect(sunScatter(3, 0, phase, 2)).toBeCloseTo(0.125, 2);
  });

  test('the energy-conserving step agrees at 8 and 64 steps on a constant medium', () => {
    /** Runs the step `steps` times over 400 m. */
    const run = (steps: number) => {
      const state = { light: 0, transmittance: 1 };

      for (let i = 0; i < steps; i += 1)
        integrateStep(state, 2, 0.01, 400 / steps);

      return state;
    };
    const coarse = run(8);
    const fine = run(64);

    expect(coarse.light).toBeCloseTo(fine.light, 5);
    expect(coarse.transmittance).toBeCloseTo(fine.transmittance, 5);
  });

  test("Medium's height profile is 0 outside the column and 1 in its body", () => {
    expect(heightProfile(-0.1, 0.8)).toBe(0);
    expect(heightProfile(0.8, 0.8)).toBe(0);
    expect(heightProfile(0.3, 0.8)).toBe(1);
  });
});

describe('wind and evolution (clouds.md section 5)', () => {
  test('a reversal keeps the speed and turns through the shortest arc', () => {
    let drift: Drift = { angle: 0, speed: 4 };
    const target = { angle: Math.PI, speed: 4 };

    for (let frame = 0; frame < 3600; frame += 1) {
      drift = easeWindInto(drift, target, 12, 1 / 60, { angle: 0, speed: 0 });
    }

    expect(drift.speed).toBeCloseTo(4, 9);
    expect(Math.abs(drift.angle)).toBeGreaterThan((178 * Math.PI) / 180);
  });

  test('wind off slows the drift without turning it', () => {
    const out = easeWindInto(
      { angle: 1, speed: 4 },
      { angle: 2, speed: 0 },
      12,
      60,
      {
        angle: 0,
        speed: 0
      }
    );

    expect(out.angle).toBe(1);
    expect(out.speed).toBeLessThan(0.04);
  });

  test("the gameplay wind's Torque y is the scene's -z", () => {
    const out = windTargetInto(0, 1, 5, 3, { angle: 0, speed: 0 });

    expect(out.angle).toBeCloseTo(-Math.PI / 2, 12);
    expect(out.speed).toBe(15);
  });

  test('the two-phase weights sum to 1 and a read is 0 at its own jump', () => {
    for (const seconds of [0, 17, 60, 119.9, 240]) {
      const { weightA, weightB } = twoPhase(seconds, 120);

      expect(weightA + weightB).toBeCloseTo(1, 12);
    }

    expect(twoPhase(240, 120).weightA).toBe(0);
    expect(twoPhase(60, 120).weightB).toBe(0);
  });
});

describe('the horizon and the shell (clouds.md sections 6 and Low)', () => {
  const bans = { alphaLower: 0.4, alphaUpper: 0, lower: 10, upper: 60 };

  test('the bans fog fully below the lower height and fade above', () => {
    expect(banFog(5, bans, 500)).toBe(1);
    expect(banFog(35, bans, 500)).toBeCloseTo(0.7, 12);
    expect(banFog(500, bans, 500)).toBe(0);
  });

  test('rayPlane is exact; rayShell agrees within 0.1% at d.y >= 0.5', () => {
    expect(rayPlane(50, 1, 1500)).toBe(1450);
    expect(rayPlane(50, 0.5, 1500)).toBe(2900);

    for (const dirY of [0.5, 0.75, 1]) {
      const plane = rayPlane(50, dirY, 1500);
      const shell = rayShell(50, dirY, 1500, 6_360_000);

      expect(Math.abs(shell - plane) / plane).toBeLessThan(0.001);
    }
  });

  test('parallax of a feature 1,500 m up at 30 degrees for 100 m of camera motion is 1.909 degrees', () => {
    const height = 1500;
    const along = height / Math.tan(Math.PI / 6);
    const angle = parallaxAngle([along, height, 0], [0, 0, 0], [0, 0, 100]);

    expect((angle * 180) / Math.PI).toBeCloseTo(1.909, 2);
  });

  test("a cloud's shadow lands height / tan(elevation) from the point under it", () => {
    expect(shadowOffset(1500, (25 * Math.PI) / 180)).toBeCloseTo(3216.8, 0);
  });
});

describe('cloud shadows (clouds.md section 8)', () => {
  test('a full column shadows, no column does not, a set sun does not', () => {
    expect(groundShadow(0, 0, 0.01, 600, 0.5, 1)).toBe(1);
    expect(groundShadow(1, 1, 0.01, 600, 0.5, 1)).toBeLessThan(0.01);
    expect(groundShadow(1, 1, 0.01, 600, 0, 1)).toBe(1);
    expect(groundShadow(1, 1, 0.01, 600, 0.5, 0.5)).toBeCloseTo(
      0.5 + 0.5 * Math.exp(-12),
      9
    );
  });
});

describe('the High map and the Ultra order (clouds.md High, Ultra)', () => {
  test('hemi-octahedral decode inverts encode over the upper hemisphere', () => {
    for (let i = 0; i <= 16; i += 1) {
      for (let j = 0; j <= 16; j += 1) {
        const [x, y, z] = hemiOctDecode(i / 16, j / 16);
        const [u, v] = hemiOctEncode(x, y, z);
        const [x2, y2, z2] = hemiOctDecode(u, v);

        expect(y).toBeGreaterThanOrEqual(0);
        expect(Math.hypot(x - x2, y - y2, z - z2)).toBeLessThan(1e-6);
      }
    }
  });

  test('bayer4 covers 0 to 15 once per 4x4 block', () => {
    const seen = new Set<number>();

    for (let y = 0; y < 4; y += 1)
      for (let x = 0; x < 4; x += 1) seen.add(bayer4(x + 8, y + 4));

    expect([...seen].toSorted((a, b) => a - b)).toEqual(
      Array.from({ length: 16 }, (_, i) => i)
    );
  });
});

// spec: docs/modern-rendering/clouds.md#one-coverage-at-every-level-t-517-part-i
describe('the slab share Low and Medium take (T-517 Part I)', () => {
  test("follows the slab's expected column over Low's within 0.03", () => {
    // `work/look-pass/i/tools/slabshare.py`: the slab's column over the 64^3 noise bake and its height profile, divided
    // by Low's `cover x thickness`, at column heights 0.3, 0.6 and 0.9 (the same within 0.03).
    const measured: readonly (readonly [number, number])[] = [
      [0.3, 0.009],
      [0.4, 0.078],
      [0.5, 0.183],
      [0.6, 0.272],
      [0.8, 0.404],
      [1, 0.507]
    ];

    for (const [cover, share] of measured) {
      expect(Math.abs(slabShare(cover) - share)).toBeLessThan(0.03);
    }
    expect(slabShare(0.2)).toBe(0);
  });
});

// T-517 Part K: Medium thins its slab by squashing the column, not by thinning the density.
// spec: docs/modern-rendering/clouds.md#one-coverage-at-every-level-t-517-part-i
describe('Medium coverage at every level (T-517 Part K)', () => {
  /** Integrates the Medium density over one column of the slab. */
  const column = (cover: number, top: number) => {
    const n = 2000;
    let sum = 0;

    for (let i = 0; i < n; i += 1) {
      sum += mediumDensity(cover, top, (i + 0.5) / n);
    }

    return sum / n;
  };

  test("the squashed column keeps the slab share of Low's column (Part I coverage)", () => {
    for (const top of [0.45, 0.6, 0.75, 0.9]) {
      for (const cover of [0.35, 0.4, 0.5, 0.6, 0.8, 1]) {
        // Low's column is `cover x G`; the slab's is `slabShare x` that.
        expect(
          Math.abs(column(cover, top) / (cover * top) - slabShare(cover))
        ).toBeLessThan(0.025);
      }
    }
  });

  test('a cloud keeps its full density inside: thinning shortens the column, never makes it translucent', () => {
    // The speckle and block defect: Part I scaled the density by `slabShare` (at most 0.53), so every cloud was
    // translucent and drew as flat blocks. Inside any column tall enough to clear the base ramp the density is the cover.
    for (const cover of [0.6, 0.8, 1]) {
      let peak = 0;

      for (let i = 0; i < 400; i += 1) {
        peak = Math.max(peak, mediumDensity(cover, 0.75, i / 400));
      }
      expect(peak).toBeGreaterThan(0.95 * cover);
    }
  });

  test('the column height is continuous and rises monotonically from zero at the slab threshold', () => {
    expect(mediumColumnHeight(SLAB_SHARE_START)).toBe(0);
    expect(mediumDensity(0.3, 0.75, 0.02)).toBe(0);
    let last = 0;

    for (let cover = SLAB_SHARE_START; cover <= 1; cover += 0.005) {
      const height = mediumColumnHeight(cover);

      expect(height).toBeGreaterThanOrEqual(last);
      expect(height - last).toBeLessThan(0.05);
      last = height;
    }
    expect(mediumColumnHeight(1)).toBeCloseTo(
      slabShare(1) / MEDIUM_PROFILE_SHARE,
      6
    );
  });

  test('the cirrus is thinned as the slab: nothing under the threshold, 0.25 at full cover', () => {
    expect(cirrusAlpha(0.2)).toBe(0);
    expect(cirrusAlpha(SLAB_SHARE_START)).toBe(0);
    expect(cirrusAlpha(1)).toBeCloseTo(0.25, 6);
    expect(cirrusAlpha(0.5)).toBeLessThan(0.25 * 0.5);
  });
});
