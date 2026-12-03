// spec: docs/specs/ui/classic-menu.md#options-access
import { valueAtLevel } from '@botzin/graphics-presets/settings';
import { expect, test } from 'bun:test';

import {
  applyModernVideoSettings,
  applyPlayerGraphicsSettings,
  attachPlayerGraphics,
  loadPlayerGraphics,
  modernExperienceSettings,
  playerGraphicsSettings,
  playerVideoSettings,
  resetClassicVideoSettings,
  setPlayerGraphics
} from './player-graphics.ts';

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
