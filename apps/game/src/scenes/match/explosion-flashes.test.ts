// The Modern explosion lights of the weapons the port does not draw (T-463, owner 2026-11-20).
// spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
import { describe, expect, test } from 'bun:test';

import { createLocalLightSink } from '../../render-kit/stack/features/local-lights/pool.ts';
import { createExplosionFlashes, FLASH_SLOTS } from './explosion-flashes.ts';

describe('explosion flashes', () => {
  test("a weapon's impact submits its explosion datablock's ramp until its lifetime ends", () => {
    const sink = createLocalLightSink();
    const flashes = createExplosionFlashes(sink);

    sink.active = true;
    // GuidedMissileExplosion: lightStartRadius 6 to lightEndRadius 3, 0.5 0.5 0 to 0 0 0, 1200 ms (guidedmissile.cs:21).
    flashes.start('GuidedMissile', 10, 20, 5);
    flashes.frame(600);
    expect(sink.count()).toBe(1);
    expect(flashes.live()).toBe(1);
    sink.clear();
    flashes.frame(700);
    expect(sink.count()).toBe(0);
    expect(flashes.live()).toBe(0);
  });

  test('nothing is submitted while the Modern local lights are off, and an unknown weapon starts nothing', () => {
    const sink = createLocalLightSink();
    const flashes = createExplosionFlashes(sink);

    flashes.start('GuidedMissile', 0, 0, 0);
    flashes.start('NoSuchWeapon', 0, 0, 0);
    flashes.frame(16);
    expect(sink.count()).toBe(0);
    expect(flashes.live()).toBe(1);
  });

  test('a volley larger than the slots reuses the oldest slot', () => {
    const sink = createLocalLightSink();
    const flashes = createExplosionFlashes(sink);

    for (let shot = 0; shot < FLASH_SLOTS + 4; shot += 1) {
      flashes.start('GuidedMissile', shot, 0, 0);
      flashes.frame(1);
    }

    expect(flashes.live()).toBe(FLASH_SLOTS);
  });
});
