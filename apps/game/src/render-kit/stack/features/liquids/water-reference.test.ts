// T-461: the Modern water's CPU reference and pure liquid data (water.md "Oracles by level", shared oracles 1 to 4).
// spec: docs/modern-rendering/water.md#oracles-by-level
import { describe, expect, test } from 'bun:test';

import {
  CASCADE_LENGTHS,
  CLASSIC_LIQUIDS,
  liquidKindOf,
  liquidLevers,
  liquidPlan,
  liquidSetupOf,
  liquidTuning,
  sameLiquids,
  spectrumChanged
} from './liquid-params.ts';
import {
  cascadeBands,
  cascadeTextures,
  causticGain,
  evolve,
  initialSpectrum,
  inverse2d,
  inverseDftRow,
  inverseStockhamRow,
  jonswapTma,
  mulberry32,
  peakFrequency,
  rippleRadiusAfter,
  type SpectrumParams,
  spreading
} from './water-reference.ts';

const PARAMS: SpectrumParams = {
  depth: 20,
  fetch: 20000,
  gamma: 3.3,
  spread: 1,
  swell: 0,
  windAngle: 0,
  windSpeed: 6
};

/** The level file's parameters of one level (packages/graphics-presets liquidQuality.json). */
const LEVELS: Record<string, Record<string, unknown>> = {
  classic: { 'liquids.acidLava': 'classic', 'water.level': 'classic' },
  high: {
    'liquids.acidLava': 'modern',
    'water.caustics': false,
    'water.fftSize': 256,
    'water.level': 'high',
    'water.rippleWindow': 512,
    'water.waveCascades': 4
  },
  low: {
    'liquids.acidLava': 'modern',
    'water.fftSize': 128,
    'water.level': 'low',
    'water.rippleWindow': null,
    'water.waveCascades': 2
  },
  medium: {
    'liquids.acidLava': 'modern',
    'water.fftSize': 128,
    'water.level': 'medium',
    'water.rippleWindow': 256,
    'water.waveCascades': 3
  },
  ultra: {
    'liquids.acidLava': 'modern',
    'water.caustics': true,
    'water.fftSize': 256,
    'water.level': 'ultra',
    'water.rippleWindow': 1024,
    'water.waveCascades': 7
  }
};

describe('water reference (water.md oracle 1, the FFT)', () => {
  test('the Stockham mirror equals the O(N^2) DFT within 1e-9 on a random 64x64 grid', () => {
    const n = 64;
    const random = mulberry32(7);
    const grid = new Float64Array(2 * n * n).map(() => random() * 2 - 1);
    const a = inverse2d(grid, n, inverseDftRow);
    const b = inverse2d(grid, n, inverseStockhamRow);
    let worst = 0;

    for (let i = 0; i < a.length; i += 1)
      worst = Math.max(worst, Math.abs((a[i] ?? 0) - (b[i] ?? 0)));

    expect(worst).toBeLessThan(1e-9);
  });

  test('the evolved height is real (Hermitian spectrum)', () => {
    const n = 32;
    const spec = initialSpectrum(n, 250, [0, Infinity], PARAMS, 3);
    const h = inverse2d(
      evolve(spec.h0, n, spec.dk, PARAMS.depth, 2.5),
      n,
      inverseStockhamRow
    );
    let imag = 0;

    for (let i = 0; i < n * n; i += 1)
      imag = Math.max(imag, Math.abs(h[2 * i + 1] ?? 0));

    expect(imag).toBeLessThan(1e-12);
  });
});

describe('spectrum statistics (water.md oracle 2)', () => {
  test('the spreading integrates to 1 at the peak', () => {
    const wp = peakFrequency(PARAMS);
    let sum = 0;
    const steps = 4096;

    for (let i = 0; i < steps; i += 1)
      sum +=
        spreading(wp, -Math.PI + ((i + 0.5) * 2 * Math.PI) / steps, PARAMS) *
        ((2 * Math.PI) / steps);

    expect(Math.abs(sum - 1)).toBeLessThan(1e-3);
  });

  test('the mean height variance over 64 seeds equals the band integral within 5 %', () => {
    const n = 32;
    let variance = 0;
    let integral = 0;
    const seeds = 64;

    for (let seed = 1; seed <= seeds; seed += 1) {
      const spec = initialSpectrum(n, 250, [0, Infinity], PARAMS, seed);
      const h = inverse2d(
        evolve(spec.h0, n, spec.dk, PARAMS.depth, 3.7),
        n,
        inverseStockhamRow
      );
      let mean = 0;
      let square = 0;

      integral = spec.integral;
      for (let i = 0; i < n * n; i += 1) {
        mean += h[2 * i] ?? 0;
        square += (h[2 * i] ?? 0) ** 2;
      }

      mean /= n * n;
      variance += square / (n * n) - mean * mean;
    }

    expect(Math.abs(variance / seeds / integral - 1)).toBeLessThan(0.05);
  });

  test('a 512 lattice over 300 m holds the 1D integral of S(w) within 1 %', () => {
    let s1 = 0;

    for (let w = 0.01; w < 40; w += 0.0005)
      s1 += jonswapTma(w, PARAMS) * 0.0005;

    const lattice = initialSpectrum(512, 300, [0, Infinity], PARAMS, 1);

    expect(Math.abs(lattice.integral / s1 - 1)).toBeLessThan(0.01);
  });

  test('the bands of the Ultra cascades partition the wave numbers, the longest tile from 0', () => {
    const bands = cascadeBands(CASCADE_LENGTHS);
    const sorted = [...bands].sort((a, b) => a[0] - b[0]);

    expect(bands[6]?.[0]).toBe(0);
    for (let index = 1; index < sorted.length; index += 1)
      expect(sorted[index]?.[0]).toBe(sorted[index - 1]?.[1] ?? -1);
    expect(sorted.at(-1)?.[1]).toBe(Infinity);
  });

  test('the upload layers pair h0(k) with conj h0(-k) and zero 1/k at k = 0', () => {
    const n = 8;
    const spec = initialSpectrum(n, 59, [0, Infinity], PARAMS, 2);
    const { amplitudes, waves } = cascadeTextures(spec.h0, n, spec.dk, 20);
    const centre = (n / 2) * n + n / 2;
    // Texel (1, 2) and its mirror (n - 1, n - 2).
    const at = 2 * n + 1;
    const mirror = (n - 2) * n + (n - 1);

    expect(waves[4 * centre + 2]).toBe(0);
    expect(amplitudes[4 * at + 2]).toBeCloseTo(spec.h0[2 * mirror] ?? 0, 6);
    expect(amplitudes[4 * at + 3]).toBeCloseTo(
      -(spec.h0[2 * mirror + 1] ?? 0),
      6
    );
  });
});

describe('ripples (water.md oracle 3)', () => {
  test('a stamp ring has the same radius at 30, 60 and 144 fps', () => {
    const radii = [30, 60, 144].map((fps) => rippleRadiusAfter(fps, 1, 30));

    expect(radii[0]).toBeGreaterThan(10);
    for (const radius of radii)
      expect(Math.abs(radius / (radii[0] ?? 1) - 1)).toBeLessThan(0.05);
  });
});

describe('caustics', () => {
  test('a flat surface gives gain 1; a converging crest brightens, a diverging trough darkens', () => {
    expect(causticGain(3, 0)).toBe(1);
    expect(causticGain(3, -0.5)).toBeGreaterThan(1);
    expect(causticGain(3, 0.5)).toBeLessThan(1);
    expect(causticGain(0, -5)).toBe(1);
    expect(causticGain(100, -0.3)).toBeLessThanOrEqual(4);
  });

  test('the gain over a gentle sine averages about 1 (light is moved, not made)', () => {
    let sum = 0;
    const steps = 1000;

    for (let i = 0; i < steps; i += 1) {
      const x = (i / steps) * 2 * Math.PI;

      // h = 0.02 sin(x): laplacian -0.02 sin(x), so the area ratio's mean stays near 1.
      sum += causticGain(2, -0.02 * Math.sin(x));
    }

    expect(Math.abs(sum / steps - 1)).toBeLessThan(0.01);
  });
});

describe('Liquid quality setup (water.md oracle 4, quality-tiers.md "Liquids")', () => {
  test('classic builds nothing; the lever defaults validate', () => {
    expect(liquidSetupOf(LEVELS.classic ?? {})).toBe(CLASSIC_LIQUIDS);
    expect(liquidPlan(CLASSIC_LIQUIDS).surface).toBe(false);
    expect(Object.keys(liquidLevers.defaults).length).toBeGreaterThan(20);
    expect(liquidLevers.defaults.rippleDamping).toBe(0.97);
  });

  test('each level builds its row', () => {
    /** Builds the liquid plan of one level file. */
    const plan = (level: string) =>
      liquidPlan(liquidSetupOf(LEVELS[level] ?? {}));
    const low = plan('low');
    const medium = plan('medium');
    const high = plan('high');
    const ultra = plan('ultra');

    expect(low.fft).toBeNull();
    expect(low.refraction).toBe(false);
    expect(low.foam).toBe('none');
    expect(low.modernAcidLava).toBe(true);
    expect(medium.fft?.roundRobin).toBe(true);
    expect(medium.fft?.n).toBe(128);
    expect(medium.fft?.lengths).toEqual([250, 59, 13.9]);
    expect(medium.fft?.heightCascades).toBe(2);
    expect(medium.ripples).toBe(256);
    expect(medium.refraction).toBe(false);
    expect(medium.foam).toBe('none');
    expect(high.fft?.roundRobin).toBe(false);
    expect(high.fft?.lengths.length).toBe(4);
    expect(high.caustics).toBe(false);
    expect(high.refraction).toBe(false);
    expect(high.foam).toBe('none');
    expect(ultra.fft?.lengths.length).toBe(7);
    expect(ultra.ripples).toBe(1024);
    expect(ultra.caustics).toBe(false);
    expect(ultra.refraction).toBe(false);
    expect(ultra.foam).toBe('none');
  });

  // spec: docs/modern-rendering/water.md#foam-behind-a-lever-t-517-part-h
  test('the T-482 foam is built only with the liquids.foam lever: off by default, one layer at medium, two above (T-517 Part H)', () => {
    expect(liquidLevers.defaults.foam).toBe(false);

    /** Builds the liquid plan of one level file with the foam lever on. */
    const foamPlan = (level: string) =>
      liquidPlan(liquidSetupOf(LEVELS[level] ?? {}), true);

    expect(foamPlan('low').foam).toBe('none');
    expect(foamPlan('medium').foam).toBe('single');
    expect(foamPlan('high').foam).toBe('layers');
    expect(foamPlan('ultra').foam).toBe('layers');
    expect(liquidPlan(CLASSIC_LIQUIDS, true).foam).toBe('none');
  });

  test('setups compare by value', () => {
    const a = liquidSetupOf(LEVELS.high ?? {});
    const b = liquidSetupOf({ ...LEVELS.high });

    expect(sameLiquids(a, b)).toBe(true);
    expect(sameLiquids(a, liquidSetupOf(LEVELS.ultra ?? {}))).toBe(false);
  });

  test('the kind of a block: lava by type, acid by its green surface (metalworld_2), water otherwise', () => {
    expect(liquidKindOf('Lava', 'lavapool')).toBe('lava');
    expect(liquidKindOf('CrustyLava')).toBe('lava');
    expect(liquidKindOf('OceanWater', '~/data/textures/water_green')).toBe(
      'acid'
    );
    expect(liquidKindOf('OceanWater', '~/data/textures/water2')).toBe('water');
  });

  test('a spectrum key change is seen once', () => {
    const last: number[] = [];

    expect(spectrumChanged(liquidTuning, last)).toBe(true);
    expect(spectrumChanged(liquidTuning, last)).toBe(false);
  });
});
