// What a GI quality level asks of the probes (T-464): High and Ultra build them, Medium and below do not; Ultra's
// `octahedral` storage reads as SH9 with the visibility tile (ADR 0054); every `gi` lever has an effect and its default.
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
import {
  applyToAll,
  resolveSettings
} from '@botzin/graphics-presets/resolve-settings';
import { SettingsError } from '@botzin/graphics-presets/settings';
import { describe, expect, test } from 'bun:test';

import { ambientSetupOf, needsBvh } from './ambient-params.ts';
import {
  DEFAULT_GI_TUNING,
  GI_EFFECT,
  giLevers,
  probeSetupOf,
  sameProbeBuild
} from './probe-gi-params.ts';

/** The resolved parameters of GI quality `name` on Shadow quality `medium` (the real-time lighting model). */
const level = (
  name: 'classic' | 'high' | 'low' | 'medium' | 'ultra',
  shadowQuality = 'medium'
): Readonly<Record<string, unknown>> => {
  const resolved = resolveSettings({
    ...applyToAll('classic'),
    giQuality: name,
    shadowQuality
  });

  if (resolved instanceof SettingsError) throw resolved;

  return resolved.params;
};

describe('probe setup per GI quality level', () => {
  test('High: 8 m x 3 layers, 64 rays, 2 bounces, SH9', () => {
    expect(probeSetupOf(level('high'))).toEqual({
      bounces: 2,
      layers: 3,
      rays: 64,
      spacing: 8,
      storage: 'sh'
    });
  });

  test('Ultra: 4 m x 3 layers, 128 rays, 3 bounces, SH9 with the visibility tile', () => {
    expect(probeSetupOf(level('ultra'))).toEqual({
      bounces: 3,
      layers: 3,
      rays: 128,
      spacing: 4,
      storage: 'sh+visibility'
    });
  });

  test('Classic, Low and Medium build no probes', () => {
    for (const name of ['classic', 'low', 'medium'] as const) {
      expect(probeSetupOf(level(name))).toBeNull();
    }
  });

  test('the ambient setup carries the probes and the BVH follows them', () => {
    const setup = ambientSetupOf(level('high'));

    expect(setup?.probes?.spacing).toBe(8);
    expect(needsBvh(setup)).toBe(true);
    // Over the baked model (Shadow quality `classic`) the resolver turns the probes off (`gi-probes-need-realtime-sun`).
    expect(probeSetupOf(level('high', 'classic'))).toBeNull();
    expect(ambientSetupOf(level('high', 'classic'))).toBeUndefined();
  });

  test('rays round to whole workgroups and the build key compares sizes', () => {
    const odd = probeSetupOf({ ...level('high'), 'gi.raysPerProbe': 50 });

    expect(odd?.rays).toBe(64);
    expect(
      sameProbeBuild(probeSetupOf(level('high')), probeSetupOf(level('high')))
    ).toBe(true);
    expect(
      sameProbeBuild(probeSetupOf(level('high')), probeSetupOf(level('ultra')))
    ).toBe(false);
    expect(sameProbeBuild(null, null)).toBe(true);
  });
});

describe('the gi lever group', () => {
  test('every lever has an effect and the source defaults match the levers', () => {
    const keys = Object.keys(giLevers.spec).sort();

    expect(Object.keys(GI_EFFECT).sort()).toEqual(keys);
    expect(Object.keys(DEFAULT_GI_TUNING).sort()).toEqual(keys);
    for (const key of keys) {
      expect(giLevers.defaults[key as keyof typeof giLevers.defaults]).toBe(
        DEFAULT_GI_TUNING[key as keyof typeof DEFAULT_GI_TUNING]
      );
    }
  });
});
