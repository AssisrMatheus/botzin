import { describe, expect, test } from 'bun:test';

import classicData from '../presets/classic.json';
import {
  applyToAll,
  type ReportEntry,
  type ResolvedSettings,
  resolveSettings
} from './resolve-settings.ts';
import { CLASSIC_ONLY_FREE_SETTINGS, DERIVED, RULES } from './rules.ts';
import {
  type Level,
  LEVELS,
  PARAM_OWNER,
  SETTINGS,
  SettingsError
} from './settings.ts';

/** Resolves and fails the test on an error value. */
const resolved = (
  ...args: Parameters<typeof resolveSettings>
): ResolvedSettings => {
  const result = resolveSettings(...args);

  if (result instanceof SettingsError) throw result;

  return result;
};

/** The adaptation entries a rule made. */
const byRule = (report: readonly ReportEntry[], rule: string) =>
  report.filter((entry) => entry.kind === 'adapted' && entry.rule === rule);

describe('the settings resolver', () => {
  // spec: docs/adr/0050-per-setting-graphics-levels.md
  test('every setting at classic resolves to exactly the Classic preset, with nothing to report', () => {
    for (const choice of [{}, applyToAll('classic')]) {
      const result = resolved(choice);

      expect(result.id).toBe('classic');
      expect(result.preset).toEqual(classicData as never);
      expect(result.params['geometry.detailScale']).toBe(1.5);
      expect(result.params['textures.quality']).toBe('classic');
      expect(result.report).toEqual([]);
    }
  });

  test('an enabled depth preference round-trips without changing the rendered preset or its parameters', () => {
    const base = resolved({});
    const saved = resolved({ depthEffects: 'ultra' });
    expect(saved.settings.depthEffects).toBe('ultra');
    expect(saved.preset).toEqual(base.preset);
    expect(saved.params).toEqual(base.params);
  });

  test('any one setting off classic makes the preset Modern, and Classic fields it does not own stay', () => {
    const result = resolved({ bloomIntensity: 1 });

    expect(result.id).toBe('modern');
    // T-517: intensity 1 is the preset's own tasteful strength; the setting scales around it.
    expect(result.preset.features.bloom).toEqual({
      radius: 0.3,
      strength: 0.5,
      threshold: 0.9
    });
    expect(
      resolved({ bloomIntensity: 2 }).preset.features.bloom?.strength
    ).toBe(1);
    expect(result.preset.lighting).toEqual(classicData.lighting as never);
    expect(result.preset.render).toEqual(classicData.render);
    expect(result.report).toEqual([]);
  });

  test('with every setting built (T-465 closed the last), a high mix reports no not-built setting', () => {
    // Shadow quality since T-454, Clouds quality since T-460, GI quality's probes since the probe GI phase, Particle
    // quality since T-465: the not-built report has no real setting left to name.
    const result = resolved({
      bloomIntensity: 0.5,
      giQuality: 'high',
      shadowQuality: 'high'
    });

    expect(result.params['shadows.cascades']).toBe(3);
    expect(result.preset.lighting).toEqual({
      model: 'realtime',
      shadows: { cascades: 3, mapSize: 2048 }
    });
    expect(result.report.filter((entry) => entry.kind === 'not-built')).toEqual(
      []
    );
  });

  test('apply to all sets every setting to that level; a missing setting takes the fallback', () => {
    const ultra = resolved(applyToAll('ultra'));

    expect(ultra.settings).toEqual(
      resolved({}, { fallback: 'ultra' }).settings
    );
    expect(ultra.settings.shadowQuality).toBe('ultra');
    expect(ultra.settings.textureQuality).toBe('ultra');
    expect(ultra.params['textures.quality']).toBe('ultra');
    expect(ultra.settings.bloomIntensity).toBe(1);
    expect(ultra.preset.render.msaaSamples).toBe(0);
    expect(ultra.preset.features.aa).toEqual({ kind: 'traa' });
    expect(ultra.preset.fog.model).toBe('layers');
  });

  test('an unknown setting or a refused value is an error value', () => {
    expect(resolveSettings({ shadows: 'high' })).toBeInstanceOf(SettingsError);
    expect(resolveSettings({ shadowQuality: 'epic' })).toBeInstanceOf(
      SettingsError
    );
    expect(resolveSettings({ cameraFov: 200 })).toBeInstanceOf(SettingsError);
  });

  test('every level of every setting resolves to a preset the schema accepts', () => {
    for (const setting of SETTINGS) {
      for (const level of LEVELS) {
        expect(resolveSettings({ [setting.id]: level })).not.toBeInstanceOf(
          SettingsError
        );
      }
    }
  });
});

// spec: docs/modern-rendering/quality-tiers.md#dependencies-and-fallbacks
describe('the dependency rules (oracle addition 1: each conflicting combination, its output and its report)', () => {
  test('TRAA with dynamic resolution becomes TAAU', () => {
    const result = resolved({ antiAliasing: 'ultra', dynamicResolution: true });

    expect(result.params['aa.kind']).toBe('taau');
    expect(byRule(result.report, 'traa-with-dynamic-resolution')).toMatchObject(
      [{ from: 'traa', param: 'aa.kind', setting: 'antiAliasing', to: 'taau' }]
    );
    expect(
      resolved({ antiAliasing: 'ultra', dynamicResolution: false }).params[
        'aa.kind'
      ]
    ).toBe('traa');
  });

  test('TRAA with a fixed Target resolution below 1 becomes TAAU (T-456)', () => {
    const result = resolved({ antiAliasing: 'ultra', targetResolution: 0.77 });

    expect(result.params['aa.kind']).toBe('taau');
    expect(byRule(result.report, 'traa-with-render-scale')).toMatchObject([
      { from: 'traa', param: 'aa.kind', setting: 'antiAliasing', to: 'taau' }
    ]);
    expect(
      resolved({ antiAliasing: 'ultra', targetResolution: 1 }).params['aa.kind']
    ).toBe('traa');
    // Auto is the other rule's: one report entry, not two.
    expect(
      byRule(
        resolved({
          antiAliasing: 'ultra',
          dynamicResolution: true,
          targetResolution: 0.77
        }).report,
        'traa-with-render-scale'
      )
    ).toHaveLength(0);
  });

  test('GTAO without a temporal anti-aliasing becomes SSAO', () => {
    // On the real-time lighting model (Shadow quality above `classic`): AO needs it (`ambient-needs-realtime-lighting`).
    const result = resolved({
      antiAliasing: 'medium',
      aoQuality: 'high',
      shadowQuality: 'medium'
    });

    expect(result.params['ao.kind']).toBe('ssao');
    expect(byRule(result.report, 'gtao-needs-temporal')).toHaveLength(1);
    expect(
      resolved({
        antiAliasing: 'high',
        aoQuality: 'high',
        shadowQuality: 'medium'
      }).params['ao.kind']
    ).toBe('gtao');
  });

  test('probe GI over Classic baked lighting turns the probes off', () => {
    const result = resolved({ giQuality: 'ultra', shadowQuality: 'classic' });

    expect(result.params['gi.kind']).toBeNull();
    expect(result.params['gi.probeSpacing']).toBeNull();
    // T-458: the sky ambient and sky visibility go with it (`ambient-needs-realtime-lighting`, below).
    expect(result.params['skyVisibility.enabled']).toBe(false);
    expect(byRule(result.report, 'gi-probes-need-realtime-sun')).toHaveLength(
      6
    );
  });

  // T-458: the ambient phase draws only on the real-time lighting model.
  test('the sky ambient, sky visibility and AO over Classic baked lighting turn off', () => {
    const result = resolved({
      antiAliasing: 'high',
      aoQuality: 'high',
      giQuality: 'medium',
      shadowQuality: 'classic'
    });

    expect(result.params['ambient.model']).toBe('classic');
    expect(result.params['skyVisibility.enabled']).toBe(false);
    expect(result.params['skyVisibility.rays']).toBeNull();
    expect(result.params['ao.kind']).toBeNull();
    expect(result.params['ao.multiBounce']).toBe(false);
    expect(result.params['prePass.scale']).toBeNull();
    expect(
      byRule(result.report, 'ambient-needs-realtime-lighting').length
    ).toBeGreaterThan(0);

    const realtime = resolved({
      antiAliasing: 'high',
      aoQuality: 'high',
      giQuality: 'medium',
      shadowQuality: 'medium'
    });

    expect(realtime.params['ambient.model']).toBe('sh');
    expect(realtime.params['ao.kind']).toBe('gtao');
    expect(
      byRule(realtime.report, 'ambient-needs-realtime-lighting')
    ).toHaveLength(0);
  });

  // spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
  test('a Classic-only device (the WebGL 2 fallback) resolves every look setting to Classic and says why', () => {
    const device = { classicOnly: true, compatibility: false, compute: false };
    const result = resolved(
      { ...applyToAll('ultra'), cameraFov: 100, limitFps: true, targetFps: 30 },
      { device }
    );
    const classicResult = resolved(applyToAll('classic'));

    // The look is Classic's, whatever the comfort settings hold.
    expect({ ...result.preset, cite: {}, id: 'classic' }).toEqual({
      ...classicResult.preset,
      cite: {}
    });
    // The player's comfort settings are not part of the look and stay as chosen.
    expect(result.settings.cameraFov).toBe(100);
    expect(result.settings.limitFps).toBe(true);
    expect(result.settings.targetFps).toBe(30);

    for (const [param, value] of Object.entries(classicResult.params)) {
      if (CLASSIC_ONLY_FREE_SETTINGS.has(PARAM_OWNER.get(param) ?? ''))
        continue;
      expect([param, result.params[param]]).toEqual([param, value]);
    }

    const locks = byRule(result.report, 'webgl2-classic-only');

    expect(locks.length).toBeGreaterThan(0);
    expect(
      new Set(locks.map((entry) => entry.setting)).has('shadowQuality')
    ).toBe(true);
    // Nothing else is left to adapt or to report as not built.
    expect(result.report).toHaveLength(locks.length);
    // A full device is unchanged.
    expect(
      byRule(resolved(applyToAll('ultra')).report, 'webgl2-classic-only')
    ).toHaveLength(0);
  });

  test('no usable compute: probes off, the fog volume becomes the march, rain streaks become the composite', () => {
    for (const device of [
      { classicOnly: false, compatibility: true, compute: true },
      { classicOnly: false, compatibility: false, compute: false }
    ]) {
      const result = resolved(applyToAll('ultra'), { device });

      expect(result.params['gi.kind']).toBeNull();
      expect(result.params['fog.evaluator']).toBe('march');
      expect(result.params['fog.volumeGrid']).toBeNull();
      expect(result.params['shafts.kind']).toBe('march');
      expect(result.params['weather.rain']).toBe('composite');
      expect(result.params['particles.gpuExtra']).toBe(0);
      expect(byRule(result.report, 'compute-unusable').length).toBeGreaterThan(
        0
      );
    }
  });

  test('shafts and the volumetric shadow need the sun shadows', () => {
    const result = resolved({
      shadowQuality: 'classic',
      volumetricsQuality: 'medium'
    });

    expect(result.params['shafts.kind']).toBeNull();
    expect(result.params['volumetricShadow.mapSize']).toBeNull();
    expect(byRule(result.report, 'shafts-need-shadows')).toHaveLength(4);
  });

  test('the flash lights need the light buffer', () => {
    const result = resolved({ particleQuality: 'high', shadowQuality: 'low' });

    expect(result.params['weather.flashLights']).toBeNull();
    expect(
      byRule(result.report, 'flash-lights-need-light-buffer')
    ).toHaveLength(1);
  });

  test('the flash in the fog needs the fog volume', () => {
    const result = resolved({
      particleQuality: 'high',
      volumetricsQuality: 'medium'
    });

    expect(result.params['weather.flashInFogVolume']).toBe(false);
    expect(
      byRule(result.report, 'flash-in-volume-needs-fog-volume')
    ).toHaveLength(1);
  });

  test('ripple stamps need the water ripples', () => {
    const result = resolved({ liquidQuality: 'low', particleQuality: 'high' });

    expect(result.params['weather.rippleStampsPerFrame']).toBeNull();
    expect(byRule(result.report, 'ripple-stamps-need-ripples')).toHaveLength(1);
  });

  test('puddles without screen reflections reflect the sky', () => {
    const result = resolved({
      particleQuality: 'high',
      reflectionQuality: 'low'
    });

    expect(result.params['weather.puddles']).toBe('sky');
    expect(
      byRule(result.report, 'puddles-need-screen-reflections')
    ).toHaveLength(1);
  });

  test('the flash map needs the Modern clouds', () => {
    const result = resolved({
      cloudsQuality: 'classic',
      particleQuality: 'high'
    });

    expect(result.params['weather.flashMap']).toBeNull();
    expect(byRule(result.report, 'flash-map-needs-modern-clouds')).toHaveLength(
      1
    );
  });

  test('every rule has a test above and fires on some combination', () => {
    expect(RULES.map((rule) => rule.id)).toEqual([
      'traa-with-dynamic-resolution',
      'traa-with-render-scale',
      'gtao-needs-temporal',
      'gi-probes-need-realtime-sun',
      'ambient-needs-realtime-lighting',
      'compute-unusable',
      'shafts-need-shadows',
      'flash-lights-need-light-buffer',
      'flash-in-volume-needs-fog-volume',
      'ripple-stamps-need-ripples',
      'puddles-need-screen-reflections',
      'flash-map-needs-modern-clouds'
    ]);
  });

  test('the derived inputs follow their consumers', () => {
    expect(resolved({}).params['prePass.scale']).toBeNull();
    expect(
      resolved({ aoQuality: 'medium', shadowQuality: 'low' }).params[
        'prePass.scale'
      ]
    ).toBe(0.5);
    expect(resolved({ shadowQuality: 'high' }).params['prePass.scale']).toBe(1);
    // spec: docs/modern-rendering/water.md#liquids-as-built-t-461
    expect(
      resolved({ liquidQuality: 'low' }).params['prePass.scale']
    ).toBeNull();
    expect(resolved({ liquidQuality: 'medium' }).params['prePass.scale']).toBe(
      0.5
    );
    // spec: docs/modern-rendering/fog.md#ground-fog
    expect(
      resolved({ volumetricsQuality: 'low' }).params['fog.groundFog']
    ).toBe(false);
    expect(
      resolved({ volumetricsQuality: 'low' }).params['prePass.scale']
    ).toBeNull();
    expect(
      resolved({ volumetricsQuality: 'medium' }).params['fog.groundFog']
    ).toBe(false);
    expect(
      resolved({ volumetricsQuality: 'high' }).params['fog.groundFog']
    ).toBe(true);
    expect(
      resolved({ volumetricsQuality: 'high' }).params['fog.groundFogDensity']
    ).toBe(1);
    expect(
      resolved({ volumetricsQuality: 'ultra' }).params['fog.groundFogDensity']
    ).toBe(1.5);
    expect(
      resolved({ volumetricsQuality: 'high' }).params['prePass.scale']
    ).toBe(0.5);
    expect(
      resolved({ volumetricsQuality: 'high' }).params[
        'fog.groundFogDisturbance'
      ]
    ).toBe(true);
    expect(
      resolved({ liquidQuality: 'ultra', shadowQuality: 'high' }).params[
        'prePass.scale'
      ]
    ).toBe(1);
    expect(resolved({ reflectionQuality: 'high' }).params.depthPyramid).toBe(
      true
    );
    expect(resolved({ motionBlur: 0.3 }).params['scenePass.velocity']).toBe(
      true
    );
    expect(resolved({ bloomIntensity: 1 }).params['scenePass.emissive']).toBe(
      true
    );
  });
});

// spec: docs/modern-rendering/quality-tiers.md#oracle-additions
test('independence: changing one setting changes only its own parameters, the rules’ and the derived ones (oracle addition 2)', () => {
  const ruled = new Set([...RULES.flatMap((rule) => rule.writes), ...DERIVED]);
  let pairs = 0;

  for (const changed of SETTINGS) {
    const own = new Set(Object.keys(changed.levels.classic));

    for (const other of SETTINGS) {
      if (other === changed) continue;

      for (const otherLevel of LEVELS) {
        for (const background of ['classic', 'ultra'] as const) {
          const base = {
            ...applyToAll(background),
            [other.id]: otherLevel
          } as Record<string, unknown>;
          const results = LEVELS.map(
            (level: Level) => resolved({ ...base, [changed.id]: level }).params
          );

          for (const [index, params] of results.entries()) {
            const previous = results[index - 1];

            if (previous === undefined) continue;

            for (const [param, value] of Object.entries(params)) {
              if (JSON.stringify(previous[param]) === JSON.stringify(value)) {
                continue;
              }

              expect(
                own.has(param) || ruled.has(param),
                `${changed.id} moved ${param} (other ${other.id}=${otherLevel})`
              ).toBe(true);
            }
          }

          pairs += 1;
        }
      }
    }
  }

  expect(pairs).toBe(
    SETTINGS.length * (SETTINGS.length - 1) * LEVELS.length * 2
  );
});
