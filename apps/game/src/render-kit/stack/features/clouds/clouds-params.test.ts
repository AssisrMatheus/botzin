// spec: docs/modern-rendering/clouds.md#the-ladder
import { SETTINGS } from '@botzin/graphics-presets/settings';
import { describe, expect, test } from 'bun:test';

import {
  cloudsLevers,
  cloudsNeedRebuild,
  cloudsParamsOf,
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
    expect(mapCoverage('swamp', 0.45)).toBe(0.8);
    expect(mapCoverage('world_1', 0.45)).toBe(0.45);
    expect(mapCoverage(undefined, 0.45)).toBe(0.45);
  });
});
