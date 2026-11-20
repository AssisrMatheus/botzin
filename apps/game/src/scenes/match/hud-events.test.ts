// spec: docs/specs/ui/hud.md#events
// ADR 0040
// The sim glue's HUD events: emitted on a change only, never per tick, from the tick's values alone.
import { describe, expect, test } from 'bun:test';

import type { HudEvent, MatchHud } from '../../shell/game-bus.ts';

import { aimAngle, aimDirection } from '../../shell/match-hud/hud-rules.ts';
import { CHARGE_CLAMP, createHudEvents } from './hud-events.ts';
import { AimTick, emptyMatchHud } from './match-hud.ts';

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
  const aim = new AimTick();
  let tick = 0;

  aim.botId = 1;

  return {
    log,
    /**
     * Feeds one 32 ms tick with `changes` and the active bot's aim.
     * @param changes the values of this tick
     * @param aimChanges the aim's values of this tick
     */
    tick: (
      changes: Partial<MatchHud> = {},
      aimChanges: Partial<AimTick> = {}
    ) => {
      tick += 1;
      Object.assign(match, { simMs: tick * 32 }, changes);
      Object.assign(aim, aimChanges);
      events.tick(match, aim);
    }
  };
};

/**
 * The aim events of a log.
 * @param log the log
 * @returns its `aim/set` events
 */
const aimEvents = (log: readonly HudEvent[]) =>
  log.filter((event) => event.type === 'aim/set');

describe('HUD events', () => {
  test('the first tick states the charge, the clock and the aim; nothing more while they stay', () => {
    const { log, tick } = detector();
    tick({ clockRemainingMs: null, power: 0 }, { pitch: 0.2, yaw: 1 });
    expect(log).toEqual([
      { power: 0, type: 'power/charge-end' },
      { remainingMs: null, type: 'clock/set' },
      { durationMs: 0, pitch: 0.2, type: 'aim/set', yaw: 1 }
    ]);
    for (let index = 0; index < 50; index += 1)
      tick({ clockRemainingMs: null });
    expect(log).toHaveLength(3);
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
    // After the first tick's charge, clock and aim.
    expect(log.slice(3).map((event) => event.type)).toEqual([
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
  test('a mouse turn: one aim event per tick whose shown tenth changes, over that tick; none while still', () => {
    const { log, tick } = detector();
    tick({}, { pitch: 0, yaw: 1 });
    log.length = 0;
    // A turn of uneven steps, as mouse motion summed per tick gives (`controls.ts` `mouseMove`, `sample`).
    const steps = [0.02, 0.0004, 0.03, 0.0001, 0.05, 0.02];
    let yaw = 1;
    let shown = Math.round(aimDirection(yaw) * 10);
    let expected = 0;
    for (const step of steps) {
      yaw += step;
      const now = Math.round(aimDirection(yaw) * 10);
      if (now !== shown) expected += 1;
      shown = now;
      tick({}, { yaw });
    }
    const turned = aimEvents(log);
    expect(turned).toHaveLength(expected);
    expect(expected).toBeLessThan(steps.length);
    for (const event of turned) expect(event).toMatchObject({ durationMs: 32 });
    // The aim rests: one event with the exact value only if the last one sent differs, then nothing.
    for (let index = 0; index < 50; index += 1) tick();
    const rest = aimEvents(log).slice(expected);
    expect(rest.length).toBeLessThanOrEqual(1);
    expect(aimEvents(log).at(-1)).toMatchObject({ pitch: 0, yaw });
  });

  test('a turn that ends inside a tenth sends the exact resting value once, at once', () => {
    const { log, tick } = detector();
    tick({}, { pitch: 0.3, yaw: 2 });
    log.length = 0;
    const step = 0.00001;
    tick({}, { pitch: 0.3 + step });
    expect(Math.round(aimAngle(0.3 + step) * 10)).toBe(
      Math.round(aimAngle(0.3) * 10)
    );
    expect(aimEvents(log)).toHaveLength(0);
    tick();
    tick();
    expect(aimEvents(log)).toEqual([
      { durationMs: 0, pitch: 0.3 + step, type: 'aim/set', yaw: 2 }
    ]);
  });

  test('another active bot (a turn passed) sets its aim at once; a followed shot holds it', () => {
    const { log, tick } = detector();
    tick({}, { botId: 1, pitch: 0.1, yaw: 1 });
    log.length = 0;
    // The feed holds the aim while no bot is followed: the same values, no event.
    for (let index = 0; index < 20; index += 1) tick();
    expect(aimEvents(log)).toHaveLength(0);
    tick({}, { botId: 2, pitch: -0.2, yaw: 4 });
    expect(aimEvents(log)).toEqual([
      { durationMs: 0, pitch: -0.2, type: 'aim/set', yaw: 4 }
    ]);
  });
});
