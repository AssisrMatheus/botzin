// The settings resolver (ADR 0050 Decision 3): a player's choice, one value per setting, expands into the full flat
// parameter set, the dependency rules adapt what cannot run together, the derived parameters follow, and the result is
// projected onto the `GraphicsPreset` the render stack already consumes. Every setting at `classic` resolves to exactly
// the Classic preset. A setting whose feature is not built yet is accepted, resolved and reported as "not built".
// spec: docs/modern-rendering/quality-tiers.md#dependencies-and-fallbacks
import type { GraphicsPreset } from './preset.ts';

import { classic, modern, validate } from './preset.ts';
import {
  type Adaptation,
  CLASSIC_ONLY_FREE_SETTINGS,
  CLASSIC_ONLY_RULE,
  derive,
  type DeviceFacts,
  FULL_DEVICE,
  RULES
} from './rules.ts';
import {
  expandSetting,
  isBuilt,
  isClassicValue,
  type Level,
  normaliseValue,
  PARAM_OWNER,
  type ParamValue,
  SETTINGS,
  SettingsError,
  type SettingValue,
  valueAtLevel
} from './settings.ts';

/** One line of the resolver's report. */
export type ReportEntry =
  | (Adaptation & { readonly setting: string })
  | {
      readonly kind: 'not-built';
      readonly setting: string;
      readonly value: SettingValue;
    };

/** The resolver's result. */
export type ResolvedSettings = {
  /** `classic` when every setting holds its `classic` value, else `modern`. */
  readonly id: 'classic' | 'modern';
  /** Every parameter: each setting's own, adapted by the rules, plus the derived ones. */
  readonly params: Readonly<Record<string, ParamValue>>;
  /** The part the render stack consumes today (ADR 0018 Decision 1's schema). */
  readonly preset: GraphicsPreset;
  /** The rules' changes, in rule order, then the settings that are not built, in display order. */
  readonly report: readonly ReportEntry[];
  /** The normalised choice: every setting, with a level for a dropdown, a number or a flag otherwise. */
  readonly settings: Readonly<Record<string, SettingValue>>;
};

/** A player's choice: one value per setting id; a missing setting takes the fallback level. */
export type SettingsChoice = Readonly<Record<string, unknown>>;

/** The choice that sets every setting to one level ("apply to all"). */
export const applyToAll = (
  level: Level
): Readonly<Record<string, SettingValue>> =>
  Object.fromEntries(
    SETTINGS.map((setting) => [setting.id, valueAtLevel(setting, level)])
  );

/** Whether two parameter values are equal (a list by its items). */
const sameParam = (a: ParamValue, b: ParamValue) =>
  a === b ||
  (Array.isArray(a) &&
    Array.isArray(b) &&
    a.length === b.length &&
    a.every((item, at) => item === b[at]));

/** Reads a parameter that the level files hold as a number. */
const numberParam = (params: ReadonlyMap<string, ParamValue>, key: string) => {
  const value = params.get(key);

  return typeof value === 'number' ? value : 0;
};

/** Projects the parameters onto the preset schema; `classic` is Classic's own value, citations included. */
// spec: docs/adr/0050-per-setting-graphics-levels.md
const toPreset = (
  id: 'classic' | 'modern',
  params: ReadonlyMap<string, ParamValue>,
  cites: Readonly<Record<string, string>>
) => {
  const aa = params.get('aa.kind');
  const intensity = numberParam(params, 'bloom.intensity');
  const cascades = numberParam(params, 'shadows.cascades');
  const fog = params.get('fog.model');
  const lighting = params.get('lighting.model');
  const bloom = modern.features.bloom;

  return validate({
    cite: id === 'classic' ? classic.cite : { ...classic.cite, ...cites },
    features: {
      ...(aa === 'smaa' || aa === 'fxaa' || aa === 'taau' || aa === 'traa'
        ? { aa: { kind: aa } }
        : {}),
      // spec: docs/modern-rendering/lens-effects.md#bloom-as-an-accent-t-517
      // Bloom intensity scales the preset's tasteful strength, so 1 is the same look at every level.
      ...(intensity > 0 && bloom !== undefined
        ? { bloom: { ...bloom, strength: intensity * bloom.strength } }
        : {})
    },
    fog: { model: fog === 'original' ? 'original' : 'layers' },
    hud: classic.hud,
    id,
    lighting: {
      model: lighting === 'realtime' ? 'realtime' : 'baked',
      shadows:
        cascades > 0
          ? { cascades, mapSize: numberParam(params, 'shadows.mapSize') }
          : 'off'
    },
    output: classic.output,
    render: {
      maxRenderDpr: classic.render.maxRenderDpr,
      msaaSamples: numberParam(params, 'render.msaaSamples')
    }
  });
};

/**
 * Resolves a choice on a device: normalises every value (an unknown setting or a refused value is an error), expands
 * each setting, runs the rules in order, adds the derived parameters and projects the preset.
 */
// spec: docs/modern-rendering/quality-tiers.md#dependencies-and-fallbacks
export const resolveSettings = (
  choice: SettingsChoice,
  {
    device = FULL_DEVICE,
    fallback = 'classic'
  }: { readonly device?: DeviceFacts; readonly fallback?: Level } = {}
): ResolvedSettings | SettingsError => {
  for (const id of Object.keys(choice)) {
    if (!SETTINGS.some((setting) => setting.id === id)) {
      return new SettingsError(`unknown setting ${id}`);
    }
  }

  const settings: Record<string, SettingValue> = {};
  const params = new Map<string, ParamValue>();
  const notBuilt: ReportEntry[] = [];
  // The Classic lock's changes, in display order, reported before the rules' own.
  const locks: ReportEntry[] = [];
  let allClassic = true;

  for (const setting of SETTINGS) {
    const given = choice[setting.id];
    const value =
      given === undefined
        ? valueAtLevel(setting, fallback)
        : normaliseValue(setting, given);

    if (value instanceof SettingsError) return value;

    settings[setting.id] = value;
    // spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
    const locked =
      device.classicOnly && !CLASSIC_ONLY_FREE_SETTINGS.has(setting.id);
    const effective =
      setting.disabled || locked ? valueAtLevel(setting, 'classic') : value;
    allClassic &&= isClassicValue(setting, effective);

    const chosen =
      locked && !setting.disabled ? expandSetting(setting, value) : undefined;

    for (const [param, held] of Object.entries(
      expandSetting(setting, effective)
    )) {
      params.set(param, held);

      const from = chosen?.[param] ?? held;

      if (!sameParam(from, held)) {
        locks.push({
          from,
          kind: 'adapted',
          param,
          reason: CLASSIC_ONLY_RULE.reason,
          rule: CLASSIC_ONLY_RULE.id,
          setting: setting.id,
          to: held
        });
      }
    }

    if (!locked && !isBuilt(setting, value)) {
      notBuilt.push({ kind: 'not-built', setting: setting.id, value });
    }
  }

  const adapted: ReportEntry[] = [...locks];

  for (const rule of RULES) {
    rule.run(
      params,
      /** Writes one parameter and records the change when the value moves. */
      (param, to) => {
        const from = params.get(param) ?? null;

        if (from === to) return;

        params.set(param, to);
        adapted.push({
          from,
          kind: 'adapted',
          param,
          reason: rule.reason,
          rule: rule.id,
          setting: PARAM_OWNER.get(param) ?? '',
          to
        });
      },
      device
    );
  }

  for (const [param, value] of Object.entries(derive(params))) {
    params.set(param, value);
  }

  const id = allClassic ? 'classic' : 'modern';
  /** The citation of a setting's chosen level, for the preset fields it owns. */
  const cite = (setting: string) => {
    const def = SETTINGS.find((known) => known.id === setting);
    const value = settings[setting];

    return def === undefined || value === undefined
      ? 'docs/adr/0050-per-setting-graphics-levels.md'
      : `${def.page}; ${def.cite[typeof value === 'string' ? value : 'classic']}`;
  };
  const preset = toPreset(id, params, {
    features:
      'docs/adr/0050-per-setting-graphics-levels.md Decision 3 (antiAliasing, bloomIntensity)',
    'fog.model': cite('volumetricsQuality'),
    id: 'docs/adr/0050-per-setting-graphics-levels.md Decision 1',
    'lighting.model': cite('shadowQuality'),
    'lighting.shadows': cite('shadowQuality'),
    'render.msaaSamples': cite('antiAliasing')
  });

  if (!('ok' in preset)) return new SettingsError(preset.message);

  return {
    id,
    params: Object.fromEntries(params),
    preset: preset.preset,
    report: [...adapted, ...notBuilt],
    settings
  };
};
