// The Modern graphics settings (ADR 0050): one level file per setting under `presets/settings/`, each mapping the five
// levels `classic` < `low` < `medium` < `high` < `ultra` to the parameter values that setting owns. Every setting at
// `classic` is the Classic preset. Pure data and pure checks: no three.js, no DOM, so Bun tests run it without a GPU and
// a production bundle may carry it (ADR 0018 Decision 1.2).
// spec: docs/modern-rendering/quality-tiers.md#the-schema
import { Ajv } from 'ajv';

import antiAliasing from '../presets/settings/antiAliasing.json';
import aoQuality from '../presets/settings/aoQuality.json';
import bloomIntensity from '../presets/settings/bloomIntensity.json';
import cameraFov from '../presets/settings/cameraFov.json';
import cameraShake from '../presets/settings/cameraShake.json';
import chromaticAberration from '../presets/settings/chromaticAberration.json';
import cloudsQuality from '../presets/settings/cloudsQuality.json';
import depthEffects from '../presets/settings/depthEffects.json';
import dynamicResolution from '../presets/settings/dynamicResolution.json';
import geometryDetail from '../presets/settings/geometryDetail.json';
import giQuality from '../presets/settings/giQuality.json';
import lensDistortion from '../presets/settings/lensDistortion.json';
import limitFps from '../presets/settings/limitFps.json';
import liquidQuality from '../presets/settings/liquidQuality.json';
import motionBlur from '../presets/settings/motionBlur.json';
import particleQuality from '../presets/settings/particleQuality.json';
import reflectionQuality from '../presets/settings/reflectionQuality.json';
import resampleSharpness from '../presets/settings/resampleSharpness.json';
import shadowQuality from '../presets/settings/shadowQuality.json';
import targetFps from '../presets/settings/targetFps.json';
import targetResolution from '../presets/settings/targetResolution.json';
import textureFiltering from '../presets/settings/textureFiltering.json';
import textureQuality from '../presets/settings/textureQuality.json';
import viewDistance from '../presets/settings/viewDistance.json';
import volumetricsQuality from '../presets/settings/volumetricsQuality.json';
import schema from '../schema/setting.schema.json';

/** The geometry detail multiplier the render stack starts with. */
// spec: docs/modern-rendering/quality-tiers.md#geometry-detail
export const CLASSIC_GEOMETRY_DETAIL_SCALE =
  geometryDetail.levels.classic['geometry.detailScale'];

/** The levels every setting has, lowest first; `classic` is the original game (ADR 0050 Decision 1). */
// spec: docs/modern-rendering/quality-tiers.md#reasoning
export const LEVELS = ['classic', 'low', 'medium', 'high', 'ultra'] as const;

/** One level name. */
export type Level = (typeof LEVELS)[number];

/** A flat parameter set, keyed by dotted path (`shadows.mapSize`). */
export type Params = Readonly<Record<string, ParamValue>>;

/** A parameter's value in a level: `null` is "off at this level". */
export type ParamValue = boolean | null | number | readonly number[] | string;

/** One setting as its level file declares it. */
export type SettingDef = {
  /** `true`: every value is built; a list: only those levels; `false`: only the `classic` value. */
  readonly built: boolean | readonly Level[];
  readonly cite: Readonly<Record<Level, string>>;
  readonly control: 'dropdown' | 'slider' | 'toggle';
  /** Keeps saved values readable while controls are hidden and only Classic parameters apply. */
  readonly disabled?: boolean;
  readonly id: string;
  readonly label: string;
  readonly levels: Readonly<Record<Level, Params>>;
  /** The feature page that explains the parameters. */
  readonly page: string;
  readonly range?: {
    readonly max: number;
    readonly min: number;
    readonly step: number;
  };
};

/** What a player's choice holds for one setting: a level for a dropdown, a number for a slider, a flag for a check. */
export type SettingValue = boolean | Level | number;

/** Indicates a malformed level file or a value a setting refuses. */
export class SettingsError extends Error {
  readonly name = 'SettingsError';
}

const check = new Ajv({ allErrors: true }).compile<SettingDef>(schema);

/** True for a string that names a level. */
export const isLevel = (value: unknown): value is Level =>
  typeof value === 'string' && (LEVELS as readonly string[]).includes(value);

/** The one parameter a slider or check drives (its levels hold exactly one key). */
export const controlParam = (setting: SettingDef) =>
  Object.keys(setting.levels.classic)[0] ?? '';

/** Checks one level file beyond the JSON Schema: equal keys at every level, and a slider's or check's one value. */
export const checkSetting = (value: unknown): SettingDef | SettingsError => {
  if (!check(value)) {
    return new SettingsError(new Ajv().errorsText(check.errors));
  }

  const keys = Object.keys(value.levels.classic).toSorted().join();

  for (const level of LEVELS) {
    if (Object.keys(value.levels[level]).toSorted().join() !== keys) {
      return new SettingsError(
        `${value.id}: level ${level} does not own the same parameters as classic`
      );
    }
  }

  if (value.control === 'dropdown') {
    return value.range === undefined
      ? value
      : new SettingsError(`${value.id}: a dropdown has no range`);
  }

  if (Object.keys(value.levels.classic).length !== 1) {
    return new SettingsError(
      `${value.id}: a ${value.control} drives one parameter`
    );
  }

  if (Array.isArray(value.built)) {
    return new SettingsError(
      `${value.id}: a ${value.control} is built or not, not per level`
    );
  }

  const param = controlParam(value);

  for (const level of LEVELS) {
    const held = value.levels[level][param];

    if (value.control === 'toggle' && typeof held !== 'boolean') {
      return new SettingsError(`${value.id}.${level}: a check holds a boolean`);
    }

    if (value.control === 'slider') {
      const range = value.range;

      if (range === undefined || range.min > range.max) {
        return new SettingsError(`${value.id}: a slider needs a range`);
      }

      if (typeof held !== 'number' || held < range.min || held > range.max) {
        return new SettingsError(
          `${value.id}.${level}: ${JSON.stringify(held)} outside [${String(range.min)}, ${String(range.max)}]`
        );
      }
    }
  }

  return value.control === 'toggle' && value.range !== undefined
    ? new SettingsError(`${value.id}: a check has no range`)
    : value;
};

/** The level files in the order the settings list shows them: checks, sliders, dropdowns (T-450's table). */
const FILES: readonly unknown[] = [
  dynamicResolution,
  limitFps,
  chromaticAberration,
  lensDistortion,
  targetResolution,
  targetFps,
  cameraFov,
  cameraShake,
  motionBlur,
  resampleSharpness,
  bloomIntensity,
  viewDistance,
  geometryDetail,
  antiAliasing,
  depthEffects,
  textureQuality,
  textureFiltering,
  shadowQuality,
  liquidQuality,
  reflectionQuality,
  aoQuality,
  giQuality,
  volumetricsQuality,
  cloudsQuality,
  particleQuality
];

/** Loads and checks every level file; a bad file, a duplicate id or a parameter two settings own is a load error. */
const load = () => {
  const settings: SettingDef[] = [];
  const owner = new Map<string, string>();

  for (const file of FILES) {
    const setting = checkSetting(file);

    if (setting instanceof SettingsError) throw setting;

    if (settings.some((known) => known.id === setting.id)) {
      throw new SettingsError(`${setting.id}: two level files`);
    }

    for (const param of Object.keys(setting.levels.classic)) {
      const held = owner.get(param);

      if (held !== undefined) {
        throw new SettingsError(`${param}: owned by ${held} and ${setting.id}`);
      }

      owner.set(param, setting.id);
    }

    settings.push(setting);
  }

  return { owner, settings };
};

const loaded = load();

/** Every setting, in display order. */
export const SETTINGS: readonly SettingDef[] = loaded.settings;

/** Settings available to graphics controls. */
export const ACTIVE_SETTINGS = SETTINGS.filter((setting) => !setting.disabled);

/** The setting that owns each parameter. */
export const PARAM_OWNER: ReadonlyMap<string, string> = loaded.owner;

/** Finds a setting by id. */
export const settingById = (id: string) =>
  SETTINGS.find((setting) => setting.id === id);

/** The value a setting holds at a level: the level for a dropdown, the level's number or flag otherwise. */
export const valueAtLevel = (
  setting: SettingDef,
  level: Level
): SettingValue => {
  if (setting.control === 'dropdown') return level;

  const held = setting.levels[level][controlParam(setting)];

  return typeof held === 'number' || typeof held === 'boolean' ? held : level;
};

/** True when the value is the setting's `classic` value. */
export const isClassicValue = (setting: SettingDef, value: SettingValue) =>
  value === valueAtLevel(setting, 'classic');

/**
 * Checks a value for a setting and normalises it: a level name for a slider or check becomes that level's number or
 * flag; a dropdown takes only a level.
 */
export const normaliseValue = (
  setting: SettingDef,
  value: unknown
): SettingsError | SettingValue => {
  if (isLevel(value)) return valueAtLevel(setting, value);

  if (setting.control === 'toggle' && typeof value === 'boolean') return value;

  const range = setting.range;

  if (
    setting.control === 'slider' &&
    range !== undefined &&
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= range.min &&
    value <= range.max
  ) {
    return value;
  }

  return new SettingsError(
    `${setting.id}: ${JSON.stringify(value)} is not ${
      setting.control === 'dropdown'
        ? `one of ${LEVELS.join(', ')}`
        : setting.control === 'toggle'
          ? 'a boolean or a level'
          : `a level or a number in [${String(range?.min)}, ${String(range?.max)}]`
    }`
  );
};

/** Whether the feature behind a value is built today (a value equal to `classic` always is: it is today's frame). */
export const isBuilt = (setting: SettingDef, value: SettingValue) => {
  if (isClassicValue(setting, value)) return true;

  if (typeof setting.built === 'boolean') return setting.built;

  return isLevel(value) && setting.built.includes(value);
};

/** The parameters one setting's value expands to (a slider's or check's value replaces its one parameter). */
export const expandSetting = (
  setting: SettingDef,
  value: SettingValue
): Params => {
  if (setting.control === 'dropdown') {
    return isLevel(value) ? setting.levels[value] : setting.levels.classic;
  }

  return { [controlParam(setting)]: value };
};
