import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import {
  onPlayerSettingsChange,
  readPlayerSettings,
  readSavedPlayerSettings,
  writePlayerSettings
} from './player-settings.ts';

const originalStorage = Object.getOwnPropertyDescriptor(
  globalThis,
  'localStorage'
);
const entries = new Map<string, string>();

beforeEach(() => {
  entries.clear();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      /** Looks up a setting in this test's browser profile. */
      getItem: (key: string) => entries.get(key) ?? null,
      /** Persists one setting in this test's browser profile. */
      setItem: (key: string, value: string) => entries.set(key, value)
    }
  });
});

afterEach(() => {
  if (originalStorage === undefined) {
    Reflect.deleteProperty(globalThis, 'localStorage');
  } else {
    Object.defineProperty(globalThis, 'localStorage', originalStorage);
  }
});

// spec: docs/modern-rendering/quality-tiers.md#player-preferences
describe('player preferences', () => {
  test('starts with the lobby defaults and leaves a fresh match graphics choice alone', () => {
    expect(readSavedPlayerSettings()).toBeUndefined();
    expect(readPlayerSettings()).toEqual({
      footIk: true,
      graphicsQuality: 'low',
      masterVolume: 100,
      musicVolume: 60,
      positionalAudio: true,
      postProcessing: false,
      sfxVolume: 100,
      shadows: true
    });
  });

  test('restores stored preferences and validates each decoded field', () => {
    const value = {
      ...readPlayerSettings(),
      footIk: false,
      graphicsQuality: 'ultra',
      masterVolume: 43,
      postProcessing: true,
      shadows: false
    } as const;

    writePlayerSettings(value);
    expect(readSavedPlayerSettings()).toEqual(value);
    const key = [...entries.keys()][0];
    expect(key).toBeDefined();

    if (key !== undefined) {
      entries.set(
        key,
        '{"footIk":"no","graphicsQuality":"classic","masterVolume":120,"musicVolume":"50","sfxVolume":-5,"shadows":0}'
      );
      expect(readPlayerSettings()).toEqual({
        ...value,
        footIk: true,
        graphicsQuality: 'low',
        masterVolume: 100,
        positionalAudio: true,
        postProcessing: false,
        sfxVolume: 0,
        shadows: true
      });
      entries.set(key, '{invalid');
      expect(readSavedPlayerSettings()).toBeUndefined();
    }
  });

  // T-537: the match follows Foot IK without a reload.
  test('tells each listener about a stored change until it stops', () => {
    const seen: boolean[] = [];
    const stop = onPlayerSettingsChange((value) => seen.push(value.footIk));

    writePlayerSettings({ ...readPlayerSettings(), footIk: false });
    stop();
    writePlayerSettings({ ...readPlayerSettings(), footIk: true });
    expect(seen).toEqual([false]);
  });

  // T-554: a stored profile without the field reads on with no onboarding record or a Modern one, else off.
  test('a stored profile without positionalAudio follows its onboarding record', () => {
    writePlayerSettings(readPlayerSettings());
    const key = [...entries.keys()].find((name) => name.includes('settings'));
    expect(key).toBeDefined();
    if (key === undefined) return;
    entries.set(key, '{"footIk":true}');
    expect(readPlayerSettings().positionalAudio).toBe(true);
    entries.set('botzin.onboarding.v1', '{"experience":"modern","version":1}');
    expect(readPlayerSettings().positionalAudio).toBe(true);
    entries.set('botzin.onboarding.v1', '{"experience":"classic","version":1}');
    expect(readPlayerSettings().positionalAudio).toBe(false);
    // The browser harnesses' record is not a choice: the original's sound.
    entries.set('botzin.onboarding.v1', 'e2e');
    expect(readPlayerSettings().positionalAudio).toBe(false);
    entries.set(key, '{"footIk":true,"positionalAudio":true}');
    expect(readPlayerSettings().positionalAudio).toBe(true);
  });
});
