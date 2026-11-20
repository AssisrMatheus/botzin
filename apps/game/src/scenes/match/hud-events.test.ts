// spec: docs/specs/ui/hud.md#events
// ADR 0040
// The sim glue's HUD events: emitted on a change only, never per tick, from the tick's values alone.
import { describe, expect, test } from 'bun:test';

import type { HudEvent, MatchHud } from '../../shell/game-bus.ts';

import { CHARGE_CLAMP, createHudEvents } from './hud-events.ts';
import { emptyMatchHud } from './match-hud.ts';

/** One tick of the SingleCannon charge: `statePowerRate` 0.3333 times 0.032 s (`image.rs`, `bin:0x4d51f0`). */
const STEP = Math.fround(Math.fround(0.3333) * Math.fround(0.032));

/**
 * A detector with a log of what it emitted (copies: the detector reuses its event objects).
 * @returns the detector, the log and a tick helper
 */
const detector = () => {
  const log: HudEvent[] = [];
  const events = createHudEvents((event) => {
    log.push({ ...event });
  });
  const match = emptyMatchHud();
  let tick = 0;

  return {
    log,
    /**
     * Feeds one 32 ms tick with `changes`.
     * @param changes the values of this tick
     */
    tick: (changes: Partial<MatchHud> = {}) => {
      tick += 1;
      Object.assign(match, { simMs: tick * 32 }, changes);
      events.tick(match);
    }
  };
};

describe('HUD events', () => {
  test('the first tick states the charge and the clock; nothing more while they stay', () => {
    const { log, tick } = detector();
    tick({ clockRemainingMs: null, power: 0 });
    expect(log).toEqual([
      { power: 0, type: 'power/charge-end' },
      { remainingMs: null, type: 'clock/set' }
    ]);
    for (let index = 0; index < 50; index += 1)
      tick({ clockRemainingMs: null });
    expect(log).toHaveLength(2);
  });

  test('a charge: one start with the rise to the clamp at the sim rate, one end at the clamp, none per tick', () => {
    const { log, tick } = detector();
    tick();
    log.length = 0;
    let power = 0;
    for (let index = 0; index < 120; index += 1) {
      power = Math.min(CHARGE_CLAMP, power + STEP);
      tick({ power });
    }
    tick({ power: 1 });
    expect(log.map((event) => event.type)).toEqual([
      'power/charge-start',
      'power/charge-end'
    ]);
    const start = log[0];
    if (start?.type !== 'power/charge-start') throw new Error('no start');
    expect(start.from).toBeCloseTo(STEP, 6);
    expect(start.to).toBe(1);
    // 0.3333 per second: (1 - first tick) / rate.
    expect(start.durationMs).toBeCloseTo((1 - STEP) / (STEP / 32), 3);
    expect(log[1]).toEqual({ power: 1, type: 'power/charge-end' });
  });

  test('a release mid-charge rests at the emptied charge', () => {
    const { log, tick } = detector();
    tick();
    tick({ power: STEP });
    tick({ power: 2 * STEP });
    tick({ power: 0 });
    expect(log.slice(2).map((event) => event.type)).toEqual([
      'power/charge-start',
      'power/charge-end'
    ]);
    expect(log.at(-1)).toEqual({ power: 0, type: 'power/charge-end' });
  });

  test('the clock: set at a turn start and at the shot, silent while it counts down, set null at the end', () => {
    const { log, tick } = detector();
    tick({ clockRemainingMs: null });
    log.length = 0;
    tick({ clockRemainingMs: 15_000 });
    for (let left = 15_000 - 32; left > 10_000; left -= 32)
      tick({ clockRemainingMs: left });
    tick({ clockRemainingMs: 1000 });
    tick({ clockRemainingMs: 968 });
    tick({ clockRemainingMs: null });
    expect(log).toEqual([
      { remainingMs: 15_000, type: 'clock/set' },
      { remainingMs: 1000, type: 'clock/set' },
      { remainingMs: null, type: 'clock/set' }
    ]);
  });

  test('the weapon name: once per new hide time, with the time left', () => {
    const { log, tick } = detector();
    tick({ weapon: 'SingleCannon', weaponNameUntilMs: 2032 });
    tick({ weapon: 'SingleCannon', weaponNameUntilMs: 2032 });
    expect(log.filter((event) => event.type === 'weapon/name-shown')).toEqual([
      { holdMs: 2000, type: 'weapon/name-shown', weapon: 'SingleCannon' }
    ]);
  });
});
