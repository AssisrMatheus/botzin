import { describe, expect, test } from 'bun:test';

import type { MatchHud } from '../shell/game-bus.ts';

import { mountedNameUntil } from './match-hud.ts';

/** The two fields `mountedNameUntil` reads from the previous HUD. */
const before = (
  weapon: null | string,
  ammo: null | number,
  weaponNameUntilMs?: number
) => ({ ammo, weapon, weaponNameUntilMs }) as MatchHud;

describe('when MountedName hides (T-163)', () => {
  test('the first tick with a mounted weapon starts the 2000 ms', () => {
    expect(mountedNameUntil('SingleCannon', 100, null, 500)).toBe(2500);
  });

  test('an ammo change restarts it, an unchanged inventory does not', () => {
    const shown = before('SingleCannon', 100, 2500);

    expect(mountedNameUntil('SingleCannon', 100, shown, 900)).toBe(2500);
    expect(mountedNameUntil('SingleCannon', 99, shown, 900)).toBe(2900);
  });

  test('no mounted weapon shows nothing new', () => {
    expect(mountedNameUntil(null, null, null, 500)).toBeUndefined();
  });
});
