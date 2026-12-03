// spec: docs/specs/ui/classic-menu.md#options-access
import {
  isLevel,
  type Level,
  LEVELS,
  valueAtLevel
} from '@botzin/graphics-presets/settings';
import { afterEach, expect, test } from 'bun:test';

import {
  applyModernVideoSettings,
  applyPlayerGraphicsSettings,
  attachPlayerGraphics,
  hasDebugTextureQuality,
  loadPlayerGraphics,
  modernExperienceSettings,
  playerGraphicsSettings,
  playerVideoSettings,
  readTextureQuality,
  resetClassicVideoSettings,
  setDebugTextureQuality,
  setPlayerGraphics
} from './player-graphics.ts';
import { readPlayerSettings, writePlayerSettings } from './player-settings.ts';

afterEach(() => {
  setDebugTextureQuality(undefined);
});

/** Saved and live preferences share one allowlist independent of any debug registry. */
test('ordinary settings survive a scene change and restricted settings cannot reach the renderer', () => {
  const updates: Record<string, unknown>[] = [];
  expect(setPlayerGraphics('targetFps', 60)).toBe(true);
  expect(setPlayerGraphics('depthEffects', 'ultra')).toBe(false);
  expect(setPlayerGraphics('viewDistance', 'ultra')).toBe(false);
  expect(setPlayerGraphics('frame.view', 'depth')).toBe(false);
  expect(setPlayerGraphics('targetFps', Number.NaN)).toBe(false);
  expect(setPlayerGraphics('cameraShake', -999)).toBe(false);
  expect(new Set(playerGraphicsSettings.map((row) => row.id)).size).toBe(
    playerGraphicsSettings.length
  );
  const detach = attachPlayerGraphics({
    /** The fixture has no renderer overrides. */
    get: () => undefined,
    /** Records a live edit. */
    set: (id, value) => updates.push({ [id]: value }),
    /** Records the choices applied at match entry. */
    setMany: (values) => updates.push({ ...values })
  });
  try {
    expect(updates).toEqual([{ targetFps: 60 }]);
    expect(setPlayerGraphics('limitFps', true)).toBe(true);
    expect(updates.at(-1)).toEqual({ limitFps: true });
  } finally {
    detach();
  }
});

/** A failed final candidate cannot leave any partial benchmark settings in the active scene. */
// spec: docs/specs/ui/classic-menu.md#graphics-benchmark
test('benchmark settings are validated together and applied once', () => {
  const batches: Record<string, unknown>[] = [];
  const detach = attachPlayerGraphics({
    /** Leaves renderer defaults untouched. */
    get: () => undefined,
    /** Detects partial writes. */
    set: () => {
      throw new Error('Unexpected single setting write');
    },
    /** Records the complete transaction. */
    setMany: (values) => batches.push({ ...values })
  });
  try {
    batches.length = 0;
    expect(
      applyPlayerGraphicsSettings({ limitFps: false, viewDistance: 'ultra' })
    ).toBe(false);
    expect(batches).toHaveLength(0);
    expect(
      applyPlayerGraphicsSettings({ limitFps: false, targetFps: 70 })
    ).toBe(true);
    expect(batches).toEqual([{ limitFps: false, targetFps: 70 }]);
  } finally {
    detach();
  }
});

test('Classic reset applies every Video default together and retains camera preferences on match entry', () => {
  const batches: Record<string, unknown>[] = [];
  const renderer = {
    /** Uses profile values for reads. */
    get: () => undefined,
    /** Individual edits are outside this batch fixture. */
    set: () => undefined,
    /** Records the reset and the next scene attachment. */
    setMany: (values: Record<string, unknown>) => batches.push({ ...values })
  };
  expect(setPlayerGraphics('cameraFov', 80)).toBe(true);
  expect(setPlayerGraphics('targetFps', 70)).toBe(true);
  const classic = Object.fromEntries(
    playerVideoSettings.map((setting) => [
      setting.id,
      valueAtLevel(setting, 'classic')
    ])
  );
  const detach = attachPlayerGraphics(renderer);
  try {
    batches.length = 0;
    expect(resetClassicVideoSettings()).toBe(true);
    expect(batches).toEqual([classic]);
  } finally {
    detach();
  }
  attachPlayerGraphics(renderer)();
  expect(batches.at(-1)).toEqual({ ...classic, cameraFov: 80 });
});

// spec: docs/specs/ui/classic-menu.md#onboarding
test('the Modern starting experience is medium with every effect switch on and the owner overrides', () => {
  const batches: Record<string, unknown>[] = [];
  const detach = attachPlayerGraphics({
    /** Uses profile values for reads. */
    get: () => undefined,
    /** Individual edits are outside this batch fixture. */
    set: () => undefined,
    /** Records the one transaction. */
    setMany: (values) => batches.push({ ...values })
  });
  try {
    batches.length = 0;
    expect(applyModernVideoSettings()).toBe(true);
    expect(batches).toHaveLength(1);
    const [applied] = batches;
    expect(Object.keys(applied ?? {}).toSorted()).toEqual(
      playerVideoSettings.map(({ id }) => id).toSorted()
    );
    expect(applied).toMatchObject({
      aoQuality: 'medium',
      bloomIntensity: 0.15,
      chromaticAberration: true,
      cloudsQuality: 'medium',
      dynamicResolution: false,
      geometryDetail: 2,
      giQuality: 'medium',
      lensDistortion: true,
      limitFps: false,
      liquidQuality: 'medium',
      motionBlur: 0,
      particleQuality: 'medium',
      reflectionQuality: 'medium',
      resampleSharpness: 0.2,
      shadowQuality: 'medium',
      textureFiltering: 'medium',
      textureQuality: 'medium',
      volumetricsQuality: 'medium'
    });
    expect(applied).toEqual(modernExperienceSettings());
  } finally {
    detach();
  }
});

// spec: docs/specs/ui/classic-menu.md#onboarding
test('a profile with no saved graphics uses the Modern experience only when the page asks for it', () => {
  const batches: Record<string, unknown>[] = [];
  const renderer = {
    /** Uses profile values for reads. */
    get: () => undefined,
    /** Individual edits are outside this fixture. */
    set: () => undefined,
    /** Records what a scene receives on attach. */
    setMany: (values: Record<string, unknown>) => batches.push({ ...values })
  };
  try {
    // This runner has no storage, so the profile has no saved graphics.
    loadPlayerGraphics('modern');
    attachPlayerGraphics(renderer)();
    expect(batches).toEqual([modernExperienceSettings()]);
    batches.length = 0;
    loadPlayerGraphics();
    attachPlayerGraphics(renderer)();
    expect(batches).toEqual([]);
  } finally {
    loadPlayerGraphics();
  }
});

// spec: docs/modern-rendering/quality-tiers.md#texture-quality
test('Texture quality persists every tier, handles legacy profiles and respects debug overrides', () => {
  const originalStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage'
  );
  const entries = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      /** Reads one stored key in this test's browser profile. */
      getItem: (key: string) => entries.get(key) ?? null,
      /** Writes one stored key in this test's browser profile. */
      setItem: (key: string, value: string) => entries.set(key, value)
    }
  });
  try {
    loadPlayerGraphics();
    expect(readTextureQuality()).toBe('classic');

    // Unset profile with Modern onboarding fallback reads `medium`.
    loadPlayerGraphics('modern');
    expect(readTextureQuality()).toBe('medium');

    // Every tier persists and survives a fresh profile reload; invalid values are refused.
    loadPlayerGraphics();
    for (const tier of LEVELS) {
      expect(setPlayerGraphics('textureQuality', tier)).toBe(true);
      expect(readTextureQuality()).toBe(tier);
      loadPlayerGraphics();
      expect(readTextureQuality()).toBe(tier);
    }
    expect(setPlayerGraphics('textureQuality', 'extreme')).toBe(false);
    expect(setPlayerGraphics('textureQuality', 3)).toBe(false);
    expect(readTextureQuality()).toBe('ultra');

    // Classic reset and Modern preset both include Texture quality.
    expect(resetClassicVideoSettings()).toBe(true);
    expect(readTextureQuality()).toBe('classic');
    expect(applyModernVideoSettings()).toBe(true);
    expect(readTextureQuality()).toBe('medium');

    // Legacy `botzin.player.graphics.v1` saved before `textureQuality` existed defaults to `classic`,
    // even when `botzin.player-settings.v1` also exists (e.g. from toggling Foot IK).
    entries.clear();
    entries.set('botzin.player.graphics.v1', '{"shadowQuality":"high"}');
    writePlayerSettings({ ...readPlayerSettings(), footIk: false });
    loadPlayerGraphics();
    expect(readTextureQuality()).toBe('classic');

    // Corrupt stored `textureQuality` is ignored cleanly.
    entries.clear();
    entries.set('botzin.player.graphics.v1', '{"textureQuality":"bogus"}');
    loadPlayerGraphics();
    expect(readTextureQuality()).toBe('classic');

    // Legacy Lobby settings (`botzin.player-settings.v1`) supply Texture quality when no graphics profile exists.
    entries.clear();
    writePlayerSettings({ ...readPlayerSettings(), graphicsQuality: 'high' });
    loadPlayerGraphics();
    expect(readTextureQuality()).toBe('high');

    // Live attached renderer value wins over storage until detached.
    let liveQuality: Level = 'low';
    const detach = attachPlayerGraphics({
      /** Supplies the active texture quality. */
      get: (id) => (id === 'textureQuality' ? liveQuality : undefined),
      /** Records live edits. */
      set: (id, value) => {
        if (id === 'textureQuality' && isLevel(value)) liveQuality = value;
      },
      /** Applies initial values. */
      setMany: () => undefined
    });
    try {
      expect(readTextureQuality()).toBe('low');

      // Debug session override wins over live/saved and clears when player writes Texture quality.
      expect(hasDebugTextureQuality()).toBe(false);
      setDebugTextureQuality('ultra');
      expect(hasDebugTextureQuality()).toBe(true);
      expect(readTextureQuality()).toBe('ultra');

      expect(setPlayerGraphics('textureQuality', 'medium')).toBe(true);
      expect(hasDebugTextureQuality()).toBe(false);
      expect(readTextureQuality()).toBe('medium');
    } finally {
      detach();
    }
  } finally {
    setDebugTextureQuality(undefined);
    if (originalStorage === undefined) {
      Reflect.deleteProperty(globalThis, 'localStorage');
    } else {
      Object.defineProperty(globalThis, 'localStorage', originalStorage);
    }
    loadPlayerGraphics();
  }
});
