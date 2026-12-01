// spec: docs/modern-rendering/clouds.md#the-ladder
import { SETTINGS } from '@botzin/graphics-presets/settings';
import { describe, expect, test } from 'bun:test';

import { CLOUD_SHAPE, cloudColumn, smoothstep } from './clouds-math.ts';
import {
  cloudsLevers,
  cloudsNeedRebuild,
  cloudsParamsOf,
  groundShadowBand,
  groundShadowShare,
  MAP_COVERAGE,
  mapCoverage
} from './clouds-params.ts';

/** The Clouds quality setting from the level files. */
const clouds = SETTINGS.find((setting) => setting.id === 'cloudsQuality');

describe('Clouds quality levels (cloudsQuality.json)', () => {
  test('classic builds nothing; low and medium build their technique', () => {
    if (clouds === undefined) throw new Error('cloudsQuality is missing');

    const kinds = (['classic', 'low', 'medium', 'high', 'ultra'] as const).map(
      (level) => cloudsParamsOf(clouds.levels[level])?.kind
    );

    expect(kinds).toEqual([
      undefined,
      'layer',
      'layer-march',
      'slab-map',
      'slab-march'
    ]);
  });

  test('a technique change rebuilds; the same level does not', () => {
    const low = cloudsParamsOf({ 'clouds.kind': 'layer' });
    const medium = cloudsParamsOf({ 'clouds.kind': 'layer-march' });

    if (low === undefined || medium === undefined) throw new Error('unbuilt');

    expect(cloudsNeedRebuild(low, medium)).toBe(true);
    expect(cloudsNeedRebuild(low, { ...low })).toBe(false);
  });
});

describe('Ultra keeps a history only under a temporal anti-aliasing (raymarching.md rule 4)', () => {
  test('taau and traa turn the history on; msaa and the lower levels do not', () => {
    expect(
      cloudsParamsOf({ 'aa.kind': 'taau', 'clouds.kind': 'slab-march' })
        ?.temporal
    ).toBe(true);
    expect(
      cloudsParamsOf({ 'aa.kind': 'msaa', 'clouds.kind': 'slab-march' })
        ?.temporal
    ).toBe(false);
    expect(
      cloudsParamsOf({ 'aa.kind': 'traa', 'clouds.kind': 'slab-map' })?.temporal
    ).toBe(false);
  });
});

describe('the clouds levers', () => {
  test('defaults validate and the coverage defaults to the map', () => {
    expect(cloudsLevers.defaults.coverage).toBe(-1);
    // T-517 Part I: swamp and iceland show their painted skies at the default coverage.
    expect(mapCoverage('swamp', 0.45)).toBe(0.45);
    expect(mapCoverage('iceland', 0.45)).toBe(0.45);
    expect(mapCoverage('deadcolony', 0.45)).toBe(0.8);
    expect(mapCoverage('world_1', 0.45)).toBe(0.45);
    expect(mapCoverage(undefined, 0.45)).toBe(0.45);
  });
});

// spec: docs/modern-rendering/clouds.md#ground-cloud-shadows
describe('the ground cloud shadow remap (T-467)', () => {
  const tuning = cloudsLevers.defaults;

  test('a clear sky shades nothing; coverage 0.5 shades 0.3 of the ground; the cap holds at full cover', () => {
    expect(groundShadowShare(0, tuning)).toBe(0);
    expect(groundShadowShare(0.5, tuning)).toBeCloseTo(0.3, 12);
    expect(groundShadowShare(1, tuning)).toBeCloseTo(tuning.shadowShareMax, 12);
    expect(groundShadowShare(Number.NaN, tuning)).toBe(0);
    expect(groundShadowBand(0, tuning, { lower: 0, upper: 0 }).lower).toBe(2);
  });

  /** The bake's columns on a grid offset from the band's own table: the share in any shade, and in full shade. */
  const measured = (coverage: number) => {
    const band = groundShadowBand(coverage, tuning, { lower: 0, upper: 0 });
    const grid = 97;
    let any = 0;
    let full = 0;
    let mask = 0;

    for (let j = 0; j < grid; j += 1) {
      for (let i = 0; i < grid; i += 1) {
        const { density } = cloudColumn((i + 0.25) / grid, (j + 0.75) / grid, {
          ...CLOUD_SHAPE,
          coverage
        });
        const shade = smoothstep(band.lower, band.upper, density);

        if (shade > 0) any += 1;
        if (shade >= 1) full += 1;
        mask += shade;
      }
    }

    const count = grid * grid;

    return { any: any / count, full: full / count, mask: mask / count };
  };

  // T-450 final validator: Clouds low and medium shaded nothing at the default coverage 0.5 (the band assumed densities
  // spread evenly over 0 to 1; the bake's reach 0.6). Measured on the bake's own twin, every coverage gets its share.
  test("the band leaves the authored share of the bake's columns in shade, at every coverage", () => {
    for (const coverage of [0.45, 0.5, 0.6, 0.75, 0.8, 1]) {
      const share = groundShadowShare(coverage, tuning);
      const { any, full } = measured(coverage);

      expect(Math.abs(any - share)).toBeLessThan(0.03);
      expect(Math.abs(full - share * (1 - tuning.shadowSoftness))).toBeLessThan(
        0.03
      );
      expect(any).toBeLessThanOrEqual(tuning.shadowShareMax + 0.02);
    }
    expect(measured(0.5).any).toBeGreaterThan(0.25);
  });

  test('a thin sky shades only under its clouds; a clear sky shades nothing', () => {
    expect(measured(0).any).toBe(0);
    for (const coverage of [0.2, 0.3]) {
      expect(measured(coverage).any).toBeLessThanOrEqual(
        groundShadowShare(coverage, tuning) + 0.02
      );
    }
  });

  test('at every coverage, and at every map coverage, at least 40 % of the ground stays sunlit', () => {
    for (let step = 0; step <= 100; step += 1) {
      expect(1 - groundShadowShare(step / 100, tuning)).toBeGreaterThanOrEqual(
        0.4
      );
    }
    for (const coverage of Object.values(MAP_COVERAGE)) {
      expect(1 - groundShadowShare(coverage, tuning)).toBeGreaterThanOrEqual(
        0.4
      );
    }
  });

  test('a shadow never takes the whole sun', () => {
    expect(tuning.shadowStrength).toBeLessThan(1);
  });
});
