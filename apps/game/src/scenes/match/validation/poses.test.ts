// spec: docs/specs/game/scenes/validation.md#the-kitchen-sink-scene
import { describe, expect, test } from 'bun:test';

import { parseDevCamera } from '../../../renderer/dev-camera.ts';
import { poseText, SINK_POSES, sinkLayout } from './poses.ts';

/** A flat ground at z = 10 everywhere. */
const flat = () => 10;

describe('the sink layout', () => {
  test('every pose is a dev camera the match parses, at the original 90 degrees horizontal', () => {
    const layout = sinkLayout({
      bot: { position: [100, -200, 10], yaw: 0 },
      emitter: [110, -200, 10],
      groundAt: flat,
      sunAzimuth: 240
    });

    expect(Object.keys(layout.poses)).toEqual([...SINK_POSES].toSorted());
    for (const text of Object.values(layout.poses)) {
      const pose = parseDevCamera(text);

      expect(pose).not.toBeInstanceOf(Error);
      if (!(pose instanceof Error)) {
        expect(pose.fovAxis).toBe('horizontal');
        expect(pose.fovDegrees).toBe(90);
      }
    }
  });

  test('the bot pose stands on the sun side, the explosion lands on the ground, the emitter pose looks at the emitter', () => {
    const layout = sinkLayout({
      bot: { position: [0, 0, 10], yaw: 0 },
      emitter: [20, 0, 10],
      groundAt: flat,
      sunAzimuth: 0
    });
    const bot = parseDevCamera(layout.poses.bot);

    expect(bot).not.toBeInstanceOf(Error);
    if (!(bot instanceof Error)) {
      // The sun stands north (+y): the camera is north of the bot, above it, looking at its chest.
      expect(bot.position[1]).toBeCloseTo(7, 6);
      expect(bot.position[2]).toBe(13);
      expect(bot.target).toEqual([0, 0, 11.1]);
    }
    const emitter = parseDevCamera(layout.poses.emitter);

    if (!(emitter instanceof Error)) expect(emitter.target).toEqual([20, 0, 12]);
    expect(layout.explosion[1]).toBeCloseTo(-8, 6);
    expect(layout.explosion[2]).toBe(10);
  });

  test('eyes stay above the ground and the liquid pose looks at the nearest point of the block, at least 25 m out', () => {
    const layout = sinkLayout({
      bot: { position: [0, 0, 10], yaw: 0 },
      // A hill of 50 m everywhere north of the bot.
      emitter: [0, -20, 10],
      /** A 50 m hill north of the bot. */
      groundAt: (_x, y) => (y > 1 ? 50 : 10),
      liquid: { max: [500, -100], min: [-500, -500], surfaceZ: 2 },
      sunAzimuth: 0
    });
    const bot = parseDevCamera(layout.poses.bot);
    const liquid = parseDevCamera(layout.poses.liquid);

    if (!(bot instanceof Error)) expect(bot.position[2]).toBe(51.5);
    expect(liquid).not.toBeInstanceOf(Error);
    if (!(liquid instanceof Error)) expect(liquid.target).toEqual([0, -100, 2]);
  });

  test('a map without ground under a point keeps the bot height, and -0 never appears', () => {
    const layout = sinkLayout({
      bot: { position: [0, 0, 5], yaw: 0 },
      emitter: [0, 0, 5],
      /** No ground anywhere. */
      groundAt: () => Number.NaN,
      sunAzimuth: 180
    });

    expect(layout.explosion[2]).toBe(5);
    expect(poseText([-0.001, 0, 0], [1, 1, 1])).toBe('0.00,0.00,0.00;1.00,1.00,1.00;90h');
    expect(Object.values(layout.poses).join(' ')).not.toContain('-0.00');
  });
});
