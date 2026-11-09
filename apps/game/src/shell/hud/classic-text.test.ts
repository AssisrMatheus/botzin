import { describe, expect, test } from 'bun:test';

import {
  botControlled,
  clockSeconds,
  mountedNameVisible,
  weaponName,
  windSpeedText
} from './classic-text.ts';

describe('the wind speed text', () => {
  test('is mCeil(ST x 3.6 x 2) for the speeds the server sends (1 to 7)', () => {
    // 3.6 x 2 = 7.2 per unit: 7.2, 14.4, 21.6, 28.8, 36, 43.2, 50.4 rounded up.
    expect([1, 2, 3, 4, 5, 6, 7].map((speed) => windSpeedText(speed))).toEqual([
      '8',
      '15',
      '22',
      '29',
      '36',
      '44',
      '51'
    ]);
    expect(windSpeedText(0)).toBe('0');
  });
});

describe('the wind figure of the a6 capture (T-163)', () => {
  test('the original read 44 because the server rolled ST 6, and the port read 22 for ST 3', () => {
    // `T154W nat=-4.21165 -4.2734 0` (`work/t-154/a6/run/stdout.log`): the natural roll's vector length is ST.
    expect(Math.hypot(-4.21165, -4.2734)).toBeCloseTo(6, 2);
    expect(windSpeedText(Math.hypot(-4.21165, -4.2734))).toBe('44');
    // The injected `Sky.setWindVelocity("-2.391375 -1.811445 0")` has length 3 and never reaches `clientCmdSetWind`.
    expect(Math.hypot(-2.391375, -1.811445)).toBeCloseTo(3, 5);
    expect(windSpeedText(Math.hypot(-2.391375, -1.811445))).toBe('22');
  });
});

describe('MountedName', () => {
  test('reads the SingleCannon description and shows for 2000 ms', () => {
    expect(weaponName('SingleCannon')).toBe('G1 SINGLE CANNON');
    expect(weaponName(null)).toBe('');
    expect(mountedNameVisible(1999, 2000)).toBe(true);
    expect(mountedNameVisible(2000, 2000)).toBe(false);
    expect(mountedNameVisible(0, undefined)).toBe(false);
  });
});

describe('the clock and the bot HUD through a turn (T-171, work/t-169/frames/hud-bottom.png)', () => {
  test('the clock pads to two digits', () => {
    expect(clockSeconds(null)).toBe('00');
    expect(clockSeconds(0)).toBe('00');
    expect(clockSeconds(4001)).toBe('05');
    expect(clockSeconds(15_000)).toBe('15');
  });

  test('the bot HUD is blank from the shot (Releasing) until the next nextTurn (Starting)', () => {
    expect(
      (
        [
          'pending',
          'starting',
          'active',
          'releasing',
          'flying',
          'ending',
          'over'
        ] as const
      ).map(botControlled)
    ).toEqual([true, true, true, false, false, false, true]);
  });
});
