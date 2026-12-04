import { applyToAll } from '@botzin/graphics-presets/resolve-settings';
import { isLevel } from '@botzin/graphics-presets/settings';

import {
  readPlayerValue,
  writePlayerValue
} from '../classic-network/profile-storage.ts';

/** Presentation preferences stored in this browser profile. Volumes are percentages. */
export type PlayerSettings = Readonly<{
  /** T-537: whether the bots' legs bend onto the drawn ground (`groundDrop` mode `ik`), else the body drop alone (`drop`). */
  footIk: boolean;
  graphicsQuality: 'high' | 'low' | 'medium' | 'ultra';
  masterVolume: number;
  musicVolume: number;
  /** T-554: whether the blimp's engine loop fades to 0 at its maximum distance (`linear`), else the original's `inverse` model. */
  positionalAudio: boolean;
  postProcessing: boolean;
  sfxVolume: number;
  shadows: boolean;
}>;

const STORAGE_KEY = 'botzin.player-settings.v1';
/** The device-wide key of the onboarding record (`onboarding/experience.ts`). */
const ONBOARDING_KEY = 'botzin.onboarding.v1';
const MAX_VOLUME = 100;
const DEFAULT_SETTINGS: PlayerSettings = {
  footIk: true,
  graphicsQuality: 'low',
  masterVolume: MAX_VOLUME,
  musicVolume: 60,
  positionalAudio: true,
  postProcessing: false,
  sfxVolume: MAX_VOLUME,
  shadows: true
};
let sessionSettings: PlayerSettings | undefined;
/** T-537: who follows a stored change (the match applies Foot IK without a reload). */
const listeners = new Set<(value: PlayerSettings) => void>();

/** Preserves valid percentages and clips values outside the slider range. */
const volume = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(MAX_VOLUME, value))
    : fallback;

/**
 * T-554: the Positional audio value of a profile that never stored one. On for a profile with no `onboarding` record
 * (it plays the Modern values) and for one that chose Modern; off for any other record, so a Classic profile and the
 * browser harnesses (whose record is not a choice) keep the original's sound.
 */
// spec: docs/specs/game/engine/audio.md#positional-audio-setting
const positionalAudioDefault = () => {
  try {
    const saved = readPlayerValue('onboarding', ONBOARDING_KEY);
    if (saved === null) return true;
    const value: unknown = JSON.parse(saved);
    return (
      typeof value === 'object' &&
      value !== null &&
      Reflect.get(value, 'experience') === 'modern'
    );
  } catch {
    // A record that is not JSON is still a record: not Modern.
    return false;
  }
};

/** Validates each saved field independently so partial settings can gain new defaults. */
const parseSettings = (data: object): PlayerSettings => {
  const graphicsQuality: unknown = Reflect.get(data, 'graphicsQuality');
  const shadows: unknown = Reflect.get(data, 'shadows');
  const postProcessing: unknown = Reflect.get(data, 'postProcessing');
  const footIk: unknown = Reflect.get(data, 'footIk');
  const positionalAudio: unknown = Reflect.get(data, 'positionalAudio');

  return {
    footIk: typeof footIk === 'boolean' ? footIk : DEFAULT_SETTINGS.footIk,
    graphicsQuality:
      isLevel(graphicsQuality) && graphicsQuality !== 'classic'
        ? graphicsQuality
        : DEFAULT_SETTINGS.graphicsQuality,
    masterVolume: volume(
      Reflect.get(data, 'masterVolume'),
      DEFAULT_SETTINGS.masterVolume
    ),
    musicVolume: volume(
      Reflect.get(data, 'musicVolume'),
      DEFAULT_SETTINGS.musicVolume
    ),
    // spec: docs/specs/game/engine/audio.md#positional-audio-setting
    // A stored profile without the field reads off when it chose Classic, else on.
    positionalAudio:
      typeof positionalAudio === 'boolean'
        ? positionalAudio
        : positionalAudioDefault(),
    postProcessing:
      typeof postProcessing === 'boolean'
        ? postProcessing
        : DEFAULT_SETTINGS.postProcessing,
    sfxVolume: volume(
      Reflect.get(data, 'sfxVolume'),
      DEFAULT_SETTINGS.sfxVolume
    ),
    shadows: typeof shadows === 'boolean' ? shadows : DEFAULT_SETTINGS.shadows
  };
};

/** Reads explicit preferences, or leaves a fresh match at its existing renderer choice. */
// spec: docs/modern-rendering/quality-tiers.md#player-preferences
export const readSavedPlayerSettings = () => {
  if (sessionSettings !== undefined) return sessionSettings;

  try {
    // spec: docs/specs/networking/accounts.md#profile
    // A profile field (`settings`), so an account carries it; the device-wide key seeds it once.
    const saved = readPlayerValue('settings', STORAGE_KEY);
    if (saved === null) return undefined;
    const value: unknown = JSON.parse(saved);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? parseSettings(value)
      : undefined;
  } catch {
    // Blocked storage and invalid JSON leave the scene's defaults available.
    return undefined;
  }
};

/** Supplies the settings the lobby controls display on startup. */
export const readPlayerSettings = () =>
  readSavedPlayerSettings() ?? {
    ...DEFAULT_SETTINGS,
    positionalAudio: positionalAudioDefault()
  };

/** Stores the current preferences, retaining them in this page if storage is unavailable. */
export const writePlayerSettings = (value: PlayerSettings) => {
  const settings = parseSettings(value);
  if (writePlayerValue('settings', JSON.stringify(settings), STORAGE_KEY))
    sessionSettings = undefined;
  else sessionSettings = settings;
  for (const listener of listeners) listener(settings);
};

/** How many followers of stored changes are registered, for the check that a disposed scene left none. */
export const playerSettingsFollowers = () => listeners.size;

/** T-537: calls `listener` with every stored change; the returned function stops it. */
// spec: docs/modern-rendering/quality-tiers.md#player-preferences
export const onPlayerSettingsChange = (
  listener: (value: PlayerSettings) => void
) => {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};

/** Turns the selected level and switches into one renderer settings transaction. */
// spec: docs/modern-rendering/quality-tiers.md#player-preferences
export const applyPlayerGraphics = <Result>(
  graphics: {
    readonly setMany: (values: Readonly<Record<string, unknown>>) => Result;
  },
  value: PlayerSettings
) => {
  const tier = applyToAll(value.graphicsQuality);
  const {
    bloomIntensity,
    chromaticAberration,
    depthEffects,
    lensDistortion,
    motionBlur
  } = value.postProcessing ? tier : applyToAll('classic');
  return graphics.setMany({
    ...tier,
    bloomIntensity,
    chromaticAberration,
    depthEffects,
    lensDistortion,
    motionBlur,
    shadowQuality: value.shadows ? value.graphicsQuality : 'classic'
  });
};
