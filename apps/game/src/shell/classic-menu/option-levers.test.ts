import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { readPlayerSettings } from '../../engine/player-settings.ts';
import { optionLeverGroups, setOptionLever } from './option-levers.ts';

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
  if (originalStorage === undefined) {
    Reflect.deleteProperty(globalThis, 'localStorage');
  } else {
    Object.defineProperty(globalThis, 'localStorage', originalStorage);
  }
});

/** The Foot IK row of a tab, if it shows one. */
const footIkRow = (tab: number) =>
  optionLeverGroups(tab)
    .flatMap((group) => group.controls)
    .find((control) => control.id === 'player.footIk');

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
