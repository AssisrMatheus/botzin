// spec: docs/specs/game/scenes/validation.md#the-kitchen-sink-scene
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { describe, expect, test } from 'bun:test';

import type { createTickDriver } from '../sim/tick-driver.ts';

import { stillDriverOf } from './still-sim.ts';

/** A fake tick driver that counts the time fed and the ticks a real one would run. */
const fakeFactory = () => {
  const fed = { calls: 0 };
  const snapshot = {
    hud: { windDirection: [1, 0, 0], windSpeed: 3 },
    tick: 0
  } as unknown as RenderSnapshot;
  const create = (() => ({
    /** Counts a feed. */
    advance: () => {
      fed.calls += 1;

      return snapshot;
    },
    /** Counts a feed. */
    advanceBlock: () => {
      fed.calls += 1;

      return snapshot;
    },
    fedMs: [0],
    /** The tick-0 snapshot. */
    latest: () => snapshot,
    /** No counters. */
    stats: () => ({ fedMs: 0, framesDrawn: 0, ticksRun: 0 })
  })) as unknown as typeof createTickDriver;

  return { create, fed, snapshot };
};

describe('the still driver', () => {
  test('every frame hands back the tick-0 snapshot and feeds the session nothing', () => {
    const fake = fakeFactory();
    const still = stillDriverOf(fake.create);
    const driver = still.create({} as never);

    expect(driver.advanceBlock({ deltaMs: 16 } as never)).toBe(fake.snapshot);
    expect(driver.advance(16)).toBe(fake.snapshot);
    expect(driver.latest()).toBe(fake.snapshot);
    expect(fake.fed.calls).toBe(0);
    expect(still.snapshot.base()).toBe(fake.snapshot);
  });

  test('the wind override draws a copy with another HUD wind; undefined restores the snapshot', () => {
    const fake = fakeFactory();
    const still = stillDriverOf(fake.create);
    const driver = still.create({} as never);

    still.snapshot.setWind([0, 1, 0], 7);

    const drawn = driver.latest() as RenderSnapshot;

    expect(drawn).not.toBe(fake.snapshot);
    expect(drawn.hud.windDirection).toEqual([0, 1, 0]);
    expect(drawn.hud.windSpeed).toBe(7);
    expect(drawn.tick).toBe(0);
    // The snapshot the session made is untouched.
    expect(fake.snapshot.hud.windSpeed).toBe(3);
    still.snapshot.setWind(undefined, 0);
    expect(driver.latest()).toBe(fake.snapshot);
  });
});
