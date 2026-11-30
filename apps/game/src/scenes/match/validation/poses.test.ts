// spec: docs/specs/game/scenes/validation.md#the-kitchen-sink-scene
import { describe, expect, test } from 'bun:test';

import { parseDevCamera } from '../../../renderer/dev-camera.ts';
import { poseText, SINK_POSES, sinkLayout, sunwardEye } from './poses.ts';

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

    if (!(emitter instanceof Error))
      expect(emitter.target).toEqual([20, 0, 12]);
    expect(layout.explosion[1]).toBeCloseTo(-8, 6);
    expect(layout.explosion[2]).toBe(10);
  });

  // T-517 Part E: on a submerged map (world_3), the `bot` pose sits under water beside the bot instead of above surfaceZ.
  test('the bot pose stays under water beside a submerged bot when terrainAt is given', () => {
    const layout = sinkLayout({
      bot: { position: [0, 0, 10], yaw: 0 },
      emitter: [20, 0, 10],
      /** Liquid surface at z = 30 above the underwater floor at z = 10. */
      groundAt: () => 30,
      liquid: { max: [100, 100], min: [-100, -100], surfaceZ: 30 },
      sunAzimuth: 0,
      terrainAt: flat
    });
    const bot = parseDevCamera(layout.poses.bot);
    const sky = parseDevCamera(layout.poses.sky);

    expect(bot).not.toBeInstanceOf(Error);
    if (!(bot instanceof Error)) {
      expect(bot.position[2]).toBe(13);
      expect(bot.position[2]).toBeLessThan(30);
    }
    expect(sky).not.toBeInstanceOf(Error);
    if (!(sky instanceof Error)) {
      expect(sky.position[2]).toBeGreaterThan(30);
    }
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
    expect(poseText([-0.001, 0, 0], [1, 1, 1])).toBe(
      '0.00,0.00,0.00;1.00,1.00,1.00;90h'
    );
    expect(Object.values(layout.poses).join(' ')).not.toContain('-0.00');
  });

  // T-450 final validator: metalworld_2's `fx` eye stood over a deck, lifted above its roof, and saw nothing.
  test('the fx frame turns away from a roof on the sun side and keeps the sun side when it is clear', () => {
    const inputs = {
      bot: { position: [0, 0, 10] as const, yaw: 0 },
      emitter: [20, 0, 10] as const,
      sunAzimuth: 0
    };
    const clear = sinkLayout({ ...inputs, groundAt: flat });
    // A roof 8 m up over the sun's side (north, y > 6): the sun-side eye would be lifted above it.
    const roofed = sinkLayout({
      ...inputs,
      /** The roof north of y = 6, the floor elsewhere. */
      groundAt: (_x: number, y: number) => (y > 6 ? 18 : 10)
    });
    /** A pose's eye in Torque axes. */
    const eyeOf = (text: string) => {
      const pose = parseDevCamera(text);

      if (pose instanceof Error) throw pose;

      return pose.position;
    };

    // The sun's side: the eye is north of the bot (Torque +y).
    expect(eyeOf(clear.poses.fx)[1]).toBeGreaterThan(10);
    // Roofed: the eye stands off the roof, at the bot's floor height plus the frame's lift, and the effects stay on the floor.
    expect(eyeOf(roofed.poses.fx)[1]).toBeLessThanOrEqual(6);
    expect(eyeOf(roofed.poses.fx)[2]).toBeLessThan(18);
    expect(roofed.fx.explosion[2]).toBe(10);

    // The bot under a 14 m roof (metalworld_2's deck): the effects move to the open floor beside it, in view.
    const covered = sinkLayout({
      ...inputs,
      emitter: [3, 3, 10] as const,
      /** The roof within 9 m of the bot, the floor elsewhere. */
      groundAt: (x: number, y: number) => (Math.hypot(x, y) < 9 ? 24 : 10)
    });
    const [px, py] = covered.fx.projectile;
    const [ex, ey, ez] = covered.fx.explosion;

    expect(Math.hypot(px, py)).toBeGreaterThan(5);
    expect(ez).toBe(10);
    expect(Math.hypot(ex, ey)).toBeGreaterThan(9);
    expect(eyeOf(covered.poses.fx)[2]).toBeLessThan(24);
  });
});

describe('the sunward pose (T-450 fix wave)', () => {
  // spec: docs/specs/game/scenes/validation.md#the-kitchen-sink-scene
  test('stands on the far side of the caster from the sun, where the line to the sun crosses it at 0.6 of its height', () => {
    /**
     *
     */
    /** Flat ground at 0 m. */
    const flat = () => 0;
    const caster = {
      base: 0,
      centre: [0, 0] as const,
      height: 20,
      name: 'rib'
    };
    const { eye, pitch, toward } = sunwardEye([50, 50, 0], flat, 0, 30, caster);
    const back = (20 * 0.6 - 1.8) / Math.tan((30 * Math.PI) / 180);

    // Sun due north (azimuth 0): the eye is south of the caster and stepped 0.3 of the distance across, at 1.8 m.
    expect(toward[0]).toBeCloseTo(0, 6);
    expect(toward[1]).toBeCloseTo(1, 6);
    expect(eye[1]).toBeCloseTo(-back, 6);
    expect(Math.abs(eye[0])).toBeCloseTo(back * 0.3, 6);
    expect(eye[2]).toBeCloseTo(1.8, 6);
    expect(pitch).toBeCloseTo((18 * Math.PI) / 180, 6);
  });

  test('without a caster, 12 m on the far side of the bot from the sun; a sun past 90 degrees is seen the other way', () => {
    /**
     *
     */
    /** Flat ground at 0 m. */
    const flat = () => 0;

    expect(sunwardEye([0, 0, 0], flat, 0, 25).eye).toEqual([
      expect.closeTo(0, 6),
      expect.closeTo(-12, 6),
      expect.closeTo(1.8, 6)
    ]);
    expect(sunwardEye([0, 0, 0], flat, 0, 170).toward[1]).toBeCloseTo(-1, 6);
  });
});
