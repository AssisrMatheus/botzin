import { describe, expect, test } from 'bun:test';

import shadowQuality from '../presets/settings/shadowQuality.json';
import {
  checkSetting,
  LEVELS,
  normaliseValue,
  type ParamValue,
  type SettingDef,
  SETTINGS,
  SettingsError
} from './settings.ts';

// The settings table's controls, by control kind.
const CONTROLS = {
  dropdown: [
    'antiAliasing',
    'depthEffects',
    'textureQuality',
    'textureFiltering',
    'shadowQuality',
    'liquidQuality',
    'reflectionQuality',
    'aoQuality',
    'giQuality',
    'volumetricsQuality',
    'cloudsQuality',
    'particleQuality'
  ],
  slider: [
    'targetResolution',
    'targetFps',
    'cameraFov',
    'cameraShake',
    'motionBlur',
    'resampleSharpness',
    'bloomIntensity',
    'viewDistance',
    'geometryDetail'
  ],
  toggle: [
    'dynamicResolution',
    'limitFps',
    'chromaticAberration',
    'lensDistortion'
  ]
} as const;

/** The order of each enum parameter from its cheapest to its richest value (oracle addition 6). */
const ENUM_ORDER: Readonly<Record<string, readonly ParamValue[]>> = {
  'aa.kind': [null, 'smaa', 'taau', 'traa'],
  'ambient.model': ['classic', 'hemisphere', 'sh'],
  'ao.kind': [null, 'ssao', 'gtao'],
  'clouds.kind': ['classic', 'layer', 'layer-march', 'slab-map', 'slab-march'],
  'dof.kind': [null, 'gaussian', 'bokeh'],
  'fog.evaluator': ['classic', 'closed-form', 'march', 'volume'],
  'fog.model': ['original', 'layers'],
  'gi.kind': [null, 'probes'],
  'gi.storage': [null, 'sh', 'octahedral'],
  'lighting.model': ['baked', 'realtime'],
  'lights.mode': ['classic', 'pool', 'buffer'],
  'liquids.acidLava': ['classic', 'modern'],
  'particles.level': [...LEVELS],
  'reflections.water': [
    'classic',
    'sky',
    'screen',
    'screen-hiz',
    'screen+planar'
  ],
  'shadows.filter': [null, 'pcf', 'pcf-wide', 'pcss'],
  'shafts.kind': [null, 'march', 'volume'],
  'textures.filter': ['classic', 'trilinear'],
  'textures.quality': [...LEVELS],
  'water.level': [...LEVELS],
  'weather.puddles': [null, 'sky', 'screen'],
  'weather.rain': ['classic', 'composite', 'streaks', 'streaks+far']
};

/** Parameters that are not monotonic from `low` to `ultra`, each with its reason (oracle addition 6 lists them). */
// spec: docs/modern-rendering/quality-tiers.md#oracle-additions
const NOT_MONOTONIC: Readonly<Record<string, string>> = {
  'aa.upscale':
    'FSR 1 upscales at low and medium; TAAU and TRAA upscale or resolve themselves',
  'dynamicResolution.enabled':
    'ultra renders at a fixed 100% so TRAA keeps its history',
  'frame.limitFps':
    'low caps the frame rate to save power; higher levels do not',
  'gi.probeSpacing': 'denser probes are a smaller spacing',
  'render.msaaSamples': 'the temporal resolves at high and ultra replace MSAA',
  'shafts.scale': 'the fog volume replaces the march at high',
  'shafts.steps': 'the fog volume replaces the march at high'
};

/** Look values: tuned once against the reference, never part of a level (oracle addition 3). */
const LOOK_PARAMS = [
  'ambient.intensity',
  'ao.intensity',
  'ao.radius',
  'bloom.radius',
  'bloom.threshold',
  'fog.colour',
  'fog.density',
  'tone.curve',
  'tone.exposure',
  'water.fresnel'
];
const LOOK_SUFFIX = /\.(?:colou?r|density|exposure|fresnel|radius|tint)$/iu;

/** A comparable rank for a parameter value, or undefined when it has none. */
const rank = (param: string, value: ParamValue) => {
  const order = ENUM_ORDER[param];

  if (order !== undefined) return order.indexOf(value);
  if (value === null) return Number.NEGATIVE_INFINITY;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return value;
  if (Array.isArray(value))
    return (value as number[]).reduce((product, size) => product * size, 1);

  return undefined;
};

describe('the settings level files', () => {
  // spec: docs/modern-rendering/quality-tiers.md#oracle-additions
  test('every control of the milestone table has one level file of its kind, and every file validates', () => {
    for (const [control, ids] of Object.entries(CONTROLS)) {
      for (const id of ids) {
        const setting = SETTINGS.find((known) => known.id === id);

        if (setting === undefined) throw new Error(`no level file for `);

        expect(setting.control).toBe(control as SettingDef['control']);
        expect(checkSetting(setting)).toBe(setting);
      }
    }

    expect(SETTINGS).toHaveLength(25);
  });

  test('every level has a citation, and every Modern value cites its page', () => {
    for (const setting of SETTINGS) {
      for (const level of LEVELS) {
        expect(setting.cite[level].length).toBeGreaterThan(0);
      }

      expect(setting.page).toMatch(/^docs\/modern-rendering\/.+\.md$/u);
    }
  });

  test('a malformed file is refused: unequal keys, a level missing, a slider out of range, a dropdown range', () => {
    const levels = shadowQuality.levels;

    expect(
      checkSetting({
        ...shadowQuality,
        levels: { ...levels, low: { ...levels.low, 'shadows.extra': 1 } }
      })
    ).toBeInstanceOf(SettingsError);
    expect(
      checkSetting({
        ...shadowQuality,
        levels: { ...levels, ultra: undefined }
      })
    ).toBeInstanceOf(SettingsError);
    expect(
      checkSetting({ ...shadowQuality, range: { max: 1, min: 0, step: 1 } })
    ).toBeInstanceOf(SettingsError);

    const bloom = SETTINGS.find((setting) => setting.id === 'bloomIntensity');

    expect(
      checkSetting({
        ...bloom,
        levels: { ...bloom?.levels, ultra: { 'bloom.intensity': 9 } }
      })
    ).toBeInstanceOf(SettingsError);
    expect(checkSetting({ ...bloom, built: ['classic'] })).toBeInstanceOf(
      SettingsError
    );
  });

  test('values: a dropdown takes a level, a slider a level or a number in range, a check a level or a flag', () => {
    const [shadows, bloom, limit] = [
      'shadowQuality',
      'bloomIntensity',
      'limitFps'
    ].map((id) => SETTINGS.find((setting) => setting.id === id)) as [
      SettingDef,
      SettingDef,
      SettingDef
    ];

    expect(normaliseValue(shadows, 'high')).toBe('high');
    expect(normaliseValue(shadows, 2)).toBeInstanceOf(SettingsError);
    expect(normaliseValue(bloom, 'classic')).toBe(0);
    expect(normaliseValue(bloom, 0.5)).toBe(0.5);
    expect(normaliseValue(bloom, 3)).toBeInstanceOf(SettingsError);
    expect(normaliseValue(limit, 'low')).toBe(true);
    expect(normaliseValue(limit, false)).toBe(false);
    expect(normaliseValue(limit, 1)).toBeInstanceOf(SettingsError);
  });

  // spec: docs/modern-rendering/quality-tiers.md#oracle-additions
  test('no look value appears in any level (oracle addition 3)', () => {
    for (const setting of SETTINGS) {
      for (const level of LEVELS) {
        for (const param of Object.keys(setting.levels[level])) {
          expect(LOOK_PARAMS).not.toContain(param);
          expect(param).not.toMatch(LOOK_SUFFIX);
        }
      }
    }
  });

  // spec: docs/modern-rendering/quality-tiers.md#oracle-additions
  test('every parameter is monotonic from low to ultra, except the listed ones (oracle addition 6)', () => {
    const modern = LEVELS.filter((level) => level !== 'classic');
    const seen = new Set<string>();

    for (const setting of SETTINGS) {
      for (const param of Object.keys(setting.levels.classic)) {
        seen.add(param);

        if (param in NOT_MONOTONIC) continue;

        const ranks = modern.map((level) =>
          rank(param, setting.levels[level][param] ?? null)
        );

        for (const [index, value] of ranks.entries()) {
          expect(value, `${param} has no order`).toBeDefined();
          expect(value, `${param} value not in its order`).not.toBe(-1);

          if (index > 0) {
            expect(
              value ?? 0,
              `${setting.id} ${param} falls at ${String(modern[index])}`
            ).toBeGreaterThanOrEqual(ranks[index - 1] ?? 0);
          }
        }
      }
    }

    // Each exception names a parameter that exists, so a stale entry is caught.
    for (const param of Object.keys(NOT_MONOTONIC)) {
      expect(seen.has(param)).toBe(true);
    }
  });
});
