import { describe, expect, test } from 'bun:test';

import type { MatchHud } from '../../shell/game-bus.ts';

import { clockAfterShot, mountedNameUntil } from './match-hud.ts';

/** The two fields `mountedNameUntil` reads from the previous HUD. */
const before = (
  weapon: null | string,
  ammo: null | number,
  weaponNameUntilMs?: number,
  phase: MatchHud['phase'] = 'active'
) => ({ ammo, phase, weapon, weaponNameUntilMs }) as MatchHud;

describe('when MountedName hides (T-163)', () => {
  test('the first tick with a mounted weapon starts the 2000 ms', () => {
    expect(mountedNameUntil('SingleCannon', 100, null, 500)).toBe(2500);
  });

  test('an ammo change restarts it, an unchanged inventory does not', () => {
    const shown = before('SingleCannon', 100, 2500);

    expect(mountedNameUntil('SingleCannon', 100, shown, 900)).toBe(2500);
    expect(mountedNameUntil('SingleCannon', 99, shown, 900)).toBe(2900);
  });

  test('no setInv reaches the tray from the shot until the next turn, the next turn sends one', () => {
    const shown = before('SingleCannon', 100, 2500);
    const flying = before('SingleCannon', 99, 2500, 'flying');

    // the shot's ammo change in flight (the control object is the camera): nothing new
    expect(mountedNameUntil('SingleCannon', 99, shown, 4000, 'flying')).toBe(
      2500
    );
    expect(mountedNameUntil('SingleCannon', 99, flying, 5000, 'ending')).toBe(
      2500
    );
    // the next turn: the same weapon and ammo, but the tray is rebuilt and the name shows for 2000 ms
    expect(mountedNameUntil('SingleCannon', 99, flying, 9000, 'starting')).toBe(
      11_000
    );
    expect(
      mountedNameUntil(
        'SingleCannon',
        99,
        before('SingleCannon', 99, 11_000, 'starting'),
        9100,
        'starting'
      )
    ).toBe(11_000);
  });

  test('no mounted weapon shows nothing new', () => {
    expect(mountedNameUntil(null, null, null, 500)).toBeUndefined();
  });
});

describe('the clock after the shot (T-171)', () => {
  /** The three fields `clockAfterShot` reads from the previous HUD. */
  const clock = (
    clockRemainingMs: null | number,
    phase: MatchHud['phase'],
    simMs: number
  ) => ({ clockRemainingMs, phase, simMs }) as MatchHud;

  test('the turn clock passes through while the sim reports it', () => {
    expect(clockAfterShot(9000, clock(9100, 'active', 0), 100)).toBe(9000);
  });

  test('the shot restarts it at 1000 ms (SetTurnClock 0), so it reads 01 and then 00', () => {
    const shot = clockAfterShot(null, clock(7000, 'active', 500), 600);
    expect(shot).toBe(1000);

    const half = clockAfterShot(null, clock(shot, 'releasing', 600), 1100);
    expect(half).toBe(500);

    const done = clockAfterShot(null, clock(half, 'flying', 1100), 1700);
    expect(done).toBe(0);
    expect(clockAfterShot(null, clock(done, 'flying', 1700), 2500)).toBe(0);
  });

  test('no clock before the first turn stays empty', () => {
    expect(clockAfterShot(null, null, 0)).toBeNull();
    expect(clockAfterShot(null, clock(null, 'starting', 0), 50)).toBeNull();
  });
});
