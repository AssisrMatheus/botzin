import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import {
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
      graphicsQuality: 'low',
      masterVolume: 100,
      musicVolume: 60,
      postProcessing: false,
      sfxVolume: 100,
      shadows: true
    });
  });

  test('restores stored preferences and validates each decoded field', () => {
    const value = {
      ...readPlayerSettings(),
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
        '{"graphicsQuality":"classic","masterVolume":120,"musicVolume":"50","sfxVolume":-5,"shadows":0}'
      );
      expect(readPlayerSettings()).toEqual({
        ...value,
        graphicsQuality: 'low',
        masterVolume: 100,
        postProcessing: false,
        sfxVolume: 0,
        shadows: true
      });
      entries.set(key, '{invalid');
      expect(readSavedPlayerSettings()).toBeUndefined();
    }
  });
});
