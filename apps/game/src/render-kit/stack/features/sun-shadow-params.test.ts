// T-454: what each Shadow quality level asks of the sun's shadow, which changes rebuild it, and the per-cascade
// arithmetic (texel, filter radius, biases, depth range) the feature writes into each cascade.
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
import {
  applyToAll,
  resolveSettings
} from '@botzin/graphics-presets/resolve-settings';
import { SettingsError } from '@botzin/graphics-presets/settings';
import { describe, expect, test } from 'bun:test';

import {
  cascadeValues,
  MIN_FILTER_TEXELS,
  SHADOW_NEAR,
  shadowLevers,
  shadowNeedsRebuild,
  STATIC_SUN_SHADOW_BUILT,
  sunShadowParamsOf,
  terrainCastsInCascades
} from './sun-shadow-params.ts';

/** The sun shadow of all-classic plus `choice`. */
const shadowOf = (choice: Readonly<Record<string, unknown>>) => {
  const resolved = resolveSettings({ ...applyToAll('classic'), ...choice });

  if (resolved instanceof SettingsError) throw resolved;

  return sunShadowParamsOf(resolved.params);
};

describe('the sun shadow a Shadow quality level builds', () => {
  test('classic builds none, and no other setting turns it on', () => {
    expect(shadowOf({})).toBeUndefined();
    expect(
      shadowOf({ aoQuality: 'ultra', reflectionQuality: 'ultra' })
    ).toBeUndefined();
    expect(shadowOf(applyToAll('classic'))).toBeUndefined();
  });

  test('each level gives its cascades, map size, distance, fade, filter and contact scale (quality-tiers.md)', () => {
    expect(shadowOf({ shadowQuality: 'low' })).toEqual({
      cascades: 1,
      contactScale: null,
      distance: 40,
      fade: false,
      filter: 'pcf',
      mapSize: 1024,
      terrainHorizon: true
    });
    expect(shadowOf({ shadowQuality: 'medium' })).toEqual({
      cascades: 2,
      contactScale: null,
      distance: 80,
      fade: true,
      filter: 'pcf',
      mapSize: 1024,
      terrainHorizon: true
    });
    expect(shadowOf({ shadowQuality: 'high' })).toEqual({
      cascades: 3,
      contactScale: 0.5,
      distance: 180,
      fade: true,
      filter: 'pcf-wide',
      mapSize: 2048,
      terrainHorizon: true
    });
    expect(shadowOf({ shadowQuality: 'ultra' })).toEqual({
      cascades: 4,
      contactScale: 1,
      distance: 300,
      fade: true,
      filter: 'pcss',
      mapSize: 2048,
      terrainHorizon: true
    });
  });

  test('a baked lighting model or no cascade builds none, whatever the other values', () => {
    expect(
      sunShadowParamsOf({
        'lighting.model': 'baked',
        'shadows.cascades': 3,
        'shadows.distance': 100,
        'shadows.filter': 'pcf',
        'shadows.mapSize': 1024
      })
    ).toBeUndefined();
    expect(
      sunShadowParamsOf({
        'lighting.model': 'realtime',
        'shadows.cascades': 0,
        'shadows.distance': 100,
        'shadows.filter': 'pcf',
        'shadows.mapSize': 1024
      })
    ).toBeUndefined();
    expect(
      sunShadowParamsOf({
        'lighting.model': 'realtime',
        'shadows.cascades': 2,
        'shadows.distance': 100,
        'shadows.filter': 'vsm',
        'shadows.mapSize': 1024
      })
    ).toBeUndefined();
  });

  test('cascades, map size, fade and filter rebuild; distance and contact scale are live', () => {
    const high = shadowOf({ shadowQuality: 'high' });
    const ultra = shadowOf({ shadowQuality: 'ultra' });

    if (high === undefined || ultra === undefined)
      throw new Error('levels missing');
    expect(shadowNeedsRebuild(high, ultra)).toBe(true);
    expect(
      shadowNeedsRebuild(high, { ...high, contactScale: 1, distance: 250 })
    ).toBe(false);
    expect(shadowNeedsRebuild(high, { ...high, mapSize: 4096 })).toBe(true);
    expect(shadowNeedsRebuild(high, { ...high, fade: false })).toBe(true);
    expect(shadowNeedsRebuild(high, { ...high, filter: 'pcf' })).toBe(true);
  });

  test('the terrain casts into the cascades until the static sun shadow (wave B) is built', () => {
    const low = shadowOf({ shadowQuality: 'low' });

    if (low === undefined) throw new Error('low missing');
    expect(STATIC_SUN_SHADOW_BUILT).toBe(false);
    expect(terrainCastsInCascades(low, STATIC_SUN_SHADOW_BUILT)).toBe(true);
    expect(terrainCastsInCascades(low, true)).toBe(false);
    expect(
      terrainCastsInCascades({ ...low, terrainHorizon: false }, true)
    ).toBe(true);
  });
});

describe('the per-cascade values', () => {
  const tuning = { ...shadowLevers.defaults };

  test('texel, normal bias and filter radius follow the cascade side; the softness keeps its width in metres', () => {
    const near = cascadeValues(20, 2048, tuning);
    const far = cascadeValues(160, 2048, tuning);

    expect(near.texel).toBeCloseTo(20 / 2048, 9);
    expect(near.normalBias).toBeCloseTo(tuning.normalBias * near.texel, 9);
    // The radius in texels times the texel is the softness in metres, on both sides of a split, never under
    // `MIN_FILTER_TEXELS` (T-454 wave-B fix: one texel left the texel steps on `medium`'s far cascade as a saw-tooth).
    expect(near.radius * near.texel).toBeCloseTo(tuning.softness, 9);
    expect(far.radius).toBe(
      Math.max(MIN_FILTER_TEXELS, tuning.softness / far.texel)
    );
    expect(far.radius * far.texel).toBeGreaterThanOrEqual(tuning.softness);
    // `medium`'s second cascade (T-454 wave-B, the `gi` scene from above): 0.66 texel of softness, filtered over two.
    expect(cascadeValues(186.8, 1024, tuning).radius).toBe(MIN_FILTER_TEXELS);
  });

  test('the depth range covers the margin and the cascade; the bias is the metres over that range, toward the sun', () => {
    const values = cascadeValues(100, 1024, tuning);

    expect(values.far).toBe(tuning.lightMargin + 150);
    expect(values.bias).toBeCloseTo(
      -tuning.depthBias / (values.far - SHADOW_NEAR),
      12
    );
    expect(values.bias).toBeLessThan(0);
  });

  test('the shadows group holds the tuning no level sets, each with a citation', () => {
    expect(Object.keys(shadowLevers.defaults).toSorted()).toEqual([
      'contactBias',
      'contactDenoiseDepth',
      'contactDenoiseSigma',
      'contactDenoiseThreshold',
      'contactDistance',
      'contactFade',
      'contactThickness',
      'depthBias',
      'lightMargin',
      'normalBias',
      'softness',
      'sunAngularSize'
    ]);
    expect(shadowLevers.defaults.contactDistance).toBeLessThan(1);
    for (const lever of shadowLevers.levers)
      expect(lever.cite?.length ?? 0).toBeGreaterThan(0);
  });
});
