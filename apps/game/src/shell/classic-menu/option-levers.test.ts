import { LEVELS } from '@botzin/graphics-presets/settings';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import {
  loadPlayerGraphics,
  readTextureQuality,
  setDebugTextureQuality
} from '../../engine/player-graphics.ts';
import { readPlayerSettings } from '../../engine/player-settings.ts';
import {
  graphicsSettingLabel,
  optionLeverGroups,
  setOptionLever
} from './option-levers.ts';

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
      /** Looks up a value in this test's browser profile. */
      getItem: (key: string) => entries.get(key) ?? null,
      /** Persists one value in this test's browser profile. */
      setItem: (key: string, value: string) => entries.set(key, value)
    }
  });
});

afterEach(() => {
  setDebugTextureQuality(undefined);
  void setLocale('en', { reload: false });
  if (originalStorage === undefined) {
    Reflect.deleteProperty(globalThis, 'localStorage');
  } else {
    Object.defineProperty(globalThis, 'localStorage', originalStorage);
  }
  loadPlayerGraphics();
});

/** The Foot IK row of a tab, if it shows one. */
const footIkRow = (tab: number) =>
  optionLeverGroups(tab)
    .flatMap((group) => group.controls)
    .find((control) => control.id === 'player.footIk');

/** The Texture quality row of a tab, if it shows one. */
const textureQualityRow = (tab: number) =>
  optionLeverGroups(tab)
    .flatMap((group) => group.controls)
    .find((control) => control.id === 'graphics.textureQuality');

// spec: docs/specs/ui/classic-menu.md#options-access
describe('Classic options Foot IK row (T-537)', () => {
  test('shows on the Video tab only, on by default', () => {
    expect(footIkRow(0)).toMatchObject({
      kind: 'boolean',
      label: 'Foot IK',
      value: true
    });
    expect(footIkRow(3)).toBeUndefined();
  });

  test('stores the choice in the player settings the lobby drawer uses', async () => {
    expect(await setOptionLever('player.footIk', false)).toBe(true);
    expect(readPlayerSettings().footIk).toBe(false);
    expect(footIkRow(0)?.value).toBe(false);
    expect(await setOptionLever('player.footIk', 'drop')).toBe(false);
    expect(readPlayerSettings().footIk).toBe(false);
    expect(await setOptionLever('player.footIk', true)).toBe(true);
    expect(readPlayerSettings().footIk).toBe(true);
  });
});

// spec: docs/modern-rendering/quality-tiers.md#texture-quality
describe('Classic options Texture quality row', () => {
  test('shows on the Video tab with all five levels and localized labels in en and pt-BR', () => {
    loadPlayerGraphics();
    void setLocale('en', { reload: false });
    expect(textureQualityRow(0)).toEqual({
      choices: [...LEVELS],
      id: 'graphics.textureQuality',
      kind: 'enum',
      label: 'Texture quality',
      value: 'classic'
    });
    expect(textureQualityRow(3)).toBeUndefined();

    void setLocale('pt-BR', { reload: false });
    expect(graphicsSettingLabel('textureQuality')).toBe(
      'Qualidade de texturas'
    );
    expect(textureQualityRow(0)?.label).toBe('Qualidade de texturas');
  });

  test('persists valid choices, updates readTextureQuality and rejects invalid values', async () => {
    loadPlayerGraphics();
    expect(await setOptionLever('graphics.textureQuality', 'high')).toBe(true);
    expect(readTextureQuality()).toBe('high');
    expect(textureQualityRow(0)?.value).toBe('high');

    expect(await setOptionLever('graphics.textureQuality', 'epic')).toBe(false);
    expect(await setOptionLever('graphics.textureQuality', 5)).toBe(false);
    expect(readTextureQuality()).toBe('high');

    loadPlayerGraphics();
    expect(readTextureQuality()).toBe('high');
    expect(textureQualityRow(0)?.value).toBe('high');
  });
});

/** The Positional audio row of a tab, if it shows one, with its group's name. */
const positionalAudioRow = (tab: number) => {
  for (const group of optionLeverGroups(tab)) {
    const control = group.controls.find(
      (row) => row.id === 'player.positionalAudio'
    );
    if (control !== undefined) return { control, group: group.name };
  }
  return undefined;
};

// spec: docs/specs/ui/classic-menu.md#options-access
describe('Classic options Positional audio row (T-554)', () => {
  test('shows in an Audio group on the Video tab only', () => {
    expect(positionalAudioRow(0)).toMatchObject({
      control: { kind: 'boolean', label: 'Positional audio', value: true },
      group: 'Audio'
    });
    expect(positionalAudioRow(3)).toBeUndefined();
  });

  test('stores the choice in the player settings the lobby drawer uses', async () => {
    expect(await setOptionLever('player.positionalAudio', false)).toBe(true);
    expect(readPlayerSettings().positionalAudio).toBe(false);
    expect(positionalAudioRow(0)?.control.value).toBe(false);
    expect(await setOptionLever('player.positionalAudio', 'on')).toBe(false);
    expect(readPlayerSettings().positionalAudio).toBe(false);
    expect(await setOptionLever('player.positionalAudio', true)).toBe(true);
    expect(readPlayerSettings().positionalAudio).toBe(true);
  });
});
