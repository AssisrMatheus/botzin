// The drone follow motion (`drone-follow.ts`), against the arithmetic of the original's per-frame update (`bin:0x4b0b30`).
import { describe, expect, test } from 'bun:test';

import {
  DRONE_FOLLOW_RATE,
  DroneFollow,
  mountWorldInto,
  yawFacing
} from './drone-follow.ts';

describe('mountWorldInto', () => {
  test('a yaw of zero adds the offset: x right, y forward, z up', () => {
    const out = new Float64Array(3);

    mountWorldInto(out, Float64Array.of(10, 20, 30, 0), [1, 0, 2]);
    expect([...out]).toEqual([11, 20, 32]);
  });

  test('the offset turns with the bot: a quarter turn puts the right-hand drone ahead on y', () => {
    const out = new Float64Array(3);

    mountWorldInto(out, Float64Array.of(0, 0, 0, Math.PI / 2), [1, 0, 2]);
    expect(out[0]).toBeCloseTo(0, 12);
    expect(out[1]).toBeCloseTo(1, 12);
    expect(out[2]).toBe(2);
  });

  test('forward is (-sin yaw, cos yaw), the Torque yaw convention', () => {
    const out = new Float64Array(3);

    mountWorldInto(out, Float64Array.of(0, 0, 0, 0.5), [0, 1, 0]);
    expect(out[0]).toBeCloseTo(-Math.sin(0.5), 12);
    expect(out[1]).toBeCloseTo(Math.cos(0.5), 12);
  });
});

describe('yawFacing', () => {
  test('is the inverse of the forward vector', () => {
    for (const yaw of [-2.5, -1, 0, 0.7, 3]) {
      expect(yawFacing(-Math.sin(yaw), Math.cos(yaw))).toBeCloseTo(yaw, 12);
    }
  });
});

describe('DroneFollow', () => {
  test('a drone at the origin takes the target and the bot heading at once', () => {
    const follow = new DroneFollow();

    follow.step(5, -3, 7, 1.2, 0.016);
    expect([follow.x, follow.y, follow.z, follow.yaw]).toEqual([5, -3, 7, 1.2]);
  });

  test('snapTo puts the drone at the bot, and the next step eases it toward the offset target', () => {
    const follow = new DroneFollow();

    follow.snapTo(10, 20, 30, 0.5);
    expect([follow.x, follow.y, follow.z, follow.yaw]).toEqual([
      10, 20, 30, 0.5
    ]);
    follow.step(11, 20, 32, 0.5, 0.5);
    // delta (1, 0, 2) times 2 * 0.5.
    expect([follow.x, follow.y, follow.z]).toEqual([11, 20, 32]);
  });

  test('a drone with every component within 0.01 of the origin still snaps', () => {
    const follow = new DroneFollow();

    follow.x = 0.01;
    follow.z = -0.01;
    follow.step(4, 4, 4, 0, 0.016);
    expect([follow.x, follow.y, follow.z]).toEqual([4, 4, 4]);
  });

  test('a drone away from the origin eases by delta times twice the frame seconds', () => {
    const follow = new DroneFollow();

    follow.x = 10;
    follow.y = 10;
    follow.z = 10;
    follow.step(20, 10, 10, 0, 0.1);
    expect(follow.x).toBeCloseTo(10 + 10 * DRONE_FOLLOW_RATE * 0.1, 12);
    expect(follow.y).toBe(10);
  });

  test('it turns toward the horizontal heading of its way while it moves', () => {
    const follow = new DroneFollow();

    follow.x = 10;
    follow.y = 10;
    follow.z = 10;
    // The way is +y, so the wanted heading is 0; the drone starts at 1 and turns by (0 - 1) * 2 * dt.
    follow.yaw = 1;
    follow.step(10, 20, 14, 2.5, 0.05);
    expect(follow.yaw).toBeCloseTo(1 - 1 * DRONE_FOLLOW_RATE * 0.05, 12);
  });

  test('the vertical part of the way does not change the heading it faces', () => {
    const level = new DroneFollow();
    const climbing = new DroneFollow();

    for (const follow of [level, climbing]) {
      follow.x = 10;
      follow.y = 10;
      follow.z = 10;
    }

    level.step(14, 10, 10, 0, 0.05);
    climbing.step(14, 10, 30, 0, 0.05);
    expect(climbing.yaw).toBe(level.yaw);
  });

  test('inside 0.1 of its target it stays put and turns to the bot heading', () => {
    const follow = new DroneFollow();

    follow.x = 10;
    follow.y = 10;
    follow.z = 10;
    follow.yaw = 0;
    follow.step(10.05, 10, 10, 1, 0.1);
    expect([follow.x, follow.y, follow.z]).toEqual([10, 10, 10]);
    expect(follow.yaw).toBeCloseTo(1 * DRONE_FOLLOW_RATE * 0.1, 12);
  });

  test('a distance of exactly 0.1 does not move it', () => {
    const follow = new DroneFollow();

    follow.x = 10;
    follow.y = 10;
    follow.z = 10;
    follow.step(10.1, 10, 10, 0, 0.1);
    expect(follow.x).toBe(10);
  });

  test('the turn takes the shortest arc across the half turn', () => {
    const follow = new DroneFollow();

    follow.x = 10;
    follow.y = 10;
    follow.z = 10;
    follow.yaw = 3;
    follow.step(10, 10, 10, -3, 0.1);
    // From 3 to -3 the short way is +0.2831853 (across pi), not -6.
    expect(follow.yaw).toBeCloseTo(3 + (2 * Math.PI - 6) * 0.2, 12);
  });

  test('it settles within the 0.1 threshold of a target that stays put', () => {
    const follow = new DroneFollow();

    follow.step(0, 0, 0, 0, 0.016);
    follow.x = 1;
    for (let frame = 0; frame < 600; frame += 1) {
      follow.step(8, 4, 2, 0.5, 1 / 60);
    }

    expect(
      Math.hypot(8 - follow.x, 4 - follow.y, 2 - follow.z)
    ).toBeLessThanOrEqual(0.1);
    expect(follow.yaw).toBeCloseTo(0.5, 1);
  });
});
