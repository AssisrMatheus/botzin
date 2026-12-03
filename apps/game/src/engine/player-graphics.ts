// spec: docs/specs/ui/classic-menu.md#options-access
import {
  isBuilt,
  isLevel,
  type Level,
  normaliseValue,
  SETTINGS,
  type SettingValue,
  valueAtLevel
} from '@botzin/graphics-presets/settings';

import type { Loop } from './loop.ts';

import {
  readPlayerValue,
  writePlayerValue
} from '../classic-network/profile-storage.ts';
import { readSavedPlayerSettings } from './player-settings.ts';

/** The graphics choices supported by the active renderer. */
type PlayerGraphicsTarget = {
  get: (id: string) => SettingValue | undefined;
  set: (id: string, value: unknown) => unknown;
  setMany: (values: Readonly<Record<string, unknown>>) => unknown;
};

/** Explicit player controls. Renderer inspection, scene visibility and simulation parameters require separate review. */
export const playerGraphicsSections = {
  display: [
    'targetResolution',
    'dynamicResolution',
    'targetFps',
    'limitFps',
    'antiAliasing',
    'resampleSharpness',
    'textureQuality',
    'textureFiltering'
  ],
  effects: [
    'bloomIntensity',
    'chromaticAberration',
    'lensDistortion',
    'motionBlur'
  ],
  environment: [
    'cloudsQuality',
    'liquidQuality',
    'reflectionQuality',
    'shadowQuality',
    'aoQuality',
    'giQuality',
    'volumetricsQuality',
    'particleQuality',
    'geometryDetail'
  ],
  movement: ['cameraFov', 'cameraShake']
} as const;

const allowed = new Set<string>(Object.values(playerGraphicsSections).flat());
export const playerGraphicsSettings = SETTINGS.filter((setting) =>
  allowed.has(setting.id)
);
const videoIds = new Set<string>([
  ...playerGraphicsSections.display,
  ...playerGraphicsSections.environment,
  ...playerGraphicsSections.effects
]);
export const playerVideoSettings = playerGraphicsSettings.filter(({ id }) =>
  videoIds.has(id)
);
/** The effect switches a starting experience turns on; the frame limiter is a display choice, not an effect. */
const effectToggles = new Set<string>(
  playerGraphicsSettings
    .filter(
      ({ control, id }) =>
        control === 'toggle' &&
        (playerGraphicsSections.effects as readonly string[]).includes(id)
    )
    .map(({ id }) => id)
);
const storageKey = 'botzin.player.graphics.v1';
type Values = Record<string, SettingValue>;

/** Applies the same allowlist, type, supported-quality and range checks to UI and saved values. */
function checked(id: string, raw: unknown) {
  const setting = playerGraphicsSettings.find((item) => item.id === id);
  if (!setting) return undefined;
  if (setting.control === 'slider' && typeof raw !== 'number') return undefined;
  if (setting.control === 'toggle' && typeof raw !== 'boolean')
    return undefined;
  const value = normaliseValue(setting, raw);
  return value instanceof Error || !isBuilt(setting, value) ? undefined : value;
}

/** What a profile with no saved graphics gets: the renderer's Classic start, or the Modern starting experience. */
let fallback: 'classic' | 'modern' = 'classic';

/** Invalid or unavailable storage leaves that preference at the renderer's default. */
function read(): Values {
  const result: Values = {};
  try {
    const stored = readPlayerValue('graphics', storageKey);
    // spec: docs/specs/ui/classic-menu.md#onboarding
    // A profile that never chose (a spectator, a room-link guest) plays with the Modern experience; nothing is saved.
    if (stored === null && fallback === 'modern')
      return modernExperienceSettings();
    const data: unknown = JSON.parse(stored ?? '{}');
    if (data && typeof data === 'object') {
      for (const setting of playerGraphicsSettings) {
        const value = checked(setting.id, Reflect.get(data, setting.id));
        if (value !== undefined) result[setting.id] = value;
      }
    }
  } catch {
    /* Private browsing and SSR can have no storage. */
  }
  return result;
}

let saved: undefined | Values;
let live: PlayerGraphicsTarget | undefined;
let activeLoop: Pick<Loop, 'isRunning' | 'start' | 'stop'> | undefined;
/** Dev/debug session override for Texture quality (`graphics.textureQuality`); never written in production. */
let debugTextureQuality: Level | undefined;

const textureListeners = new Set<() => void>();

/** Subscribes shell artwork to player, scene and debug texture-quality changes. */
export const onTextureQualityChange = (notify: () => void) => {
  textureListeners.add(notify);
  return () => {
    textureListeners.delete(notify);
  };
};

/** Reads are deferred to listeners so debug overrides follow the same precedence as the renderer. */
const notifyTextureQuality = () => {
  for (const notify of textureListeners) notify();
};

/** Validates and commits the selected graphics settings as one renderer and profile update. */
// spec: docs/specs/ui/classic-menu.md#graphics-benchmark
export function applyPlayerGraphicsSettings(values: Readonly<Values>) {
  const patch: Values = {};
  for (const [id, raw] of Object.entries(values)) {
    const value = checked(id, raw);
    if (value === undefined) return false;
    patch[id] = value;
  }
  if (live?.setMany(patch) instanceof Error) return false;
  if (Object.hasOwn(patch, 'textureQuality')) debugTextureQuality = undefined;
  saved = { ...(saved ?? read()), ...patch };
  writePlayerValue('graphics', JSON.stringify(saved), storageKey);
  if (Object.hasOwn(patch, 'textureQuality')) notifyTextureQuality();
  return true;
}

/** Applies saved settings when a normal match attaches and releases the scene on teardown. */
export function attachPlayerGraphics(
  settings: NonNullable<typeof live>,
  loop?: typeof activeLoop
) {
  const values = (saved ??= read());
  if (Object.keys(values).length) settings.setMany(values);
  live = settings;
  activeLoop = loop;
  notifyTextureQuality();
  return () => {
    if (live === settings) {
      live = undefined;
      activeLoop = undefined;
      notifyTextureQuality();
    }
  };
}

/** True while a dev/debug session lever or command overrides Texture quality. */
export function hasDebugTextureQuality() {
  return debugTextureQuality !== undefined;
}

/**
 * Loads the selected player's renderer preferences before the shell attaches a scene.
 * @param whenUnset what a profile with no saved graphics uses; a debug page keeps `classic`, the renderer's own start
 */
export function loadPlayerGraphics(
  whenUnset: 'classic' | 'modern' = 'classic'
) {
  fallback = whenUnset;
  saved = read();
  notifyTextureQuality();
}

/** The value the currently mounted renderer is using, or the choice for the next match. */
export function playerGraphicsValue(
  setting: (typeof SETTINGS)[number],
  baseline: Level = 'classic'
) {
  return (
    live?.get(setting.id) ??
    (saved ??= read())[setting.id] ??
    valueAtLevel(setting, baseline)
  );
}

/**
 * Reads the active Texture quality tier (`classic` | `low` | `medium` | `high` | `ultra`) for the next scene load.
 * Pure synchronous read matching `ReadTextureQuality` (`work/texture-setting.md`).
 */
// spec: docs/modern-rendering/quality-tiers.md#texture-quality
export function readTextureQuality(): Level {
  if (debugTextureQuality !== undefined) return debugTextureQuality;
  const active = live?.get('textureQuality');
  if (isLevel(active)) return active;
  const values = (saved ??= read());
  if (isLevel(values.textureQuality)) return values.textureQuality;
  if (Object.keys(values).length === 0) {
    const legacy = readSavedPlayerSettings();
    if (legacy !== undefined) return legacy.graphicsQuality;
  }
  return 'classic';
}

/** Restores the Video controls from the same Classic preset used by the renderer. */
export function resetClassicVideoSettings() {
  return applyPlayerGraphicsSettings(
    Object.fromEntries(
      playerVideoSettings.map((setting) => [
        setting.id,
        valueAtLevel(setting, 'classic')
      ])
    )
  );
}

/** What the Modern starting experience sets apart from each setting's `medium` level (owner, 2026-12-02, T-549). */
// spec: docs/specs/ui/classic-menu.md#onboarding
export const MODERN_EXPERIENCE_OVERRIDES: Readonly<Values> = {
  bloomIntensity: 0.15,
  dynamicResolution: false,
  geometryDetail: 2,
  motionBlur: 0,
  resampleSharpness: 0.2
};

/** The Video values of the Modern starting experience: `medium`, every effect switch on, then the overrides. */
// spec: docs/specs/ui/classic-menu.md#onboarding
export const modernExperienceSettings = (): Values => ({
  ...Object.fromEntries(
    playerVideoSettings.map((setting) => [
      setting.id,
      effectToggles.has(setting.id) || valueAtLevel(setting, 'medium')
    ])
  ),
  ...MODERN_EXPERIENCE_OVERRIDES
});

/** Saves and applies the Modern starting experience as one transaction. */
// spec: docs/specs/ui/classic-menu.md#onboarding
export function applyModernVideoSettings() {
  return applyPlayerGraphicsSettings(modernExperienceSettings());
}

/** Sets or clears the dev/debug session override for Texture quality (never called in production). */
export function setDebugTextureQuality(level: Level | undefined) {
  debugTextureQuality = level;
  notifyTextureQuality();
}

/** Applies an approved edit before saving it. Refused changes leave the last good choice intact. */
export function setPlayerGraphics(id: string, raw: unknown) {
  const value = checked(id, raw);
  if (value === undefined || live?.set(id, value) instanceof Error)
    return false;
  if (id === 'textureQuality') debugTextureQuality = undefined;
  saved = { ...(saved ?? read()), [id]: value };
  writePlayerValue('graphics', JSON.stringify(saved), storageKey);
  if (id === 'textureQuality') notifyTextureQuality();
  return true;
}

/** Pauses the covered match renderer so that only the visible benchmark consumes GPU frame time. */
export function suspendPlayerRendering() {
  const loop = activeLoop;
  if (!loop?.isRunning()) return undefined;
  loop.stop();
  return () => {
    if (activeLoop === loop) loop.start();
  };
}
