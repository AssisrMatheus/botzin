// T-151: the camera's formulas against the rules cited in `camera-rig.ts` (`docs/research/camera.md`).
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { describe, expect, test } from 'bun:test';
import { Object3D, PerspectiveCamera, Vector3 } from 'three/webgpu';

import type { FrameInfo } from '../../engine/loop.ts';

import { parseDevCamera, verticalFov } from '../../renderer/dev-camera.ts';
import {
  CAMERA_OFFSET,
  type CameraParams,
  type CameraPose,
  createCameraDirector,
  createCameraRig,
  createMatchRig,
  createModeReadout,
  forwardOf,
  LOOK_LIMIT,
  MAX_FREELOOK,
  ORBIT_MAX_PITCH,
  orbitPose,
  type RayCast,
  SAMPLE_BLIMP,
  SAMPLE_EYE_ELEVATION,
  SAMPLE_HEAD_YAW,
  SAMPLE_ORBIT_ELEVATION,
  SAMPLE_ORBIT_YAW,
  SAMPLE_POS,
  thirdPersonPose,
  type Vec3
} from './camera-rig.ts';
import { quantiseAngle } from './controls.ts';

const params: CameraParams = {
  blimpHeight: 150,
  blimpPitch: 0.6,
  blimpStep: 0.064_000_003_039_836_88,
  botMaxDist: 5,
  botMinDist: 0.2,
  botOrbitRotPitch: 0.1,
  cameraRadius: 0.05,
  collisionAdjust: 0.1,
  headDecay: 0.5,
  immediateLook: true,
  itemMaxDist: 8,
  itemMinDist: 0.2,
  itemRotPitch: 0.5,
  orbitFollowIdleTicks: 156,
  orbitFollowLerp: 0.2,
  orbitMaxDist: 18,
  orbitMinDist: 2,
  orbitRotPitch: 0.2,
  zoomSpeedMs: 1000
};

/** A ray that never hits. */
const open: RayCast = {
  /** No surface: `t` -1 and a zero normal. */
  into: (_from, _to, out) => {
    out.fill(0);
    out[0] = -1;
  }
};

/** A ray that hits at fraction `t` on a surface with `normal`. */
const wall = (t: number, normal: Vec3): RayCast => ({
  /** The wall's hit fraction and normal. */
  into: (_from, _to, out) => {
    out[0] = t;
    out[1] = normal[0];
    out[2] = normal[1];
    out[3] = normal[2];
  }
});

/** A fresh output pose. */
const pose = (): CameraPose => ({ forward: [0, 0, 0], position: [0, 0, 0] });
/** Fresh scratch vectors. */
const scratch = () => ({
  end: [0, 0, 0] as Vec3,
  far: [0, 0, 0] as Vec3,
  vec: [0, 0, 0] as Vec3
});

describe('third person', () => {
  test('sits (max - min) behind the eye along its aim (cameraMaxDist 5, player.cs:586)', () => {
    const out = thirdPersonPose(
      params,
      open,
      scratch(),
      { elevation: 0, eye: [1, 2, 10], pos: 1, yaw: 0 },
      pose()
    );

    expect(out.forward).toEqual([-0, 1, 0]);
    expect(out.position[0]).toBeCloseTo(1);
    expect(out.position[1]).toBeCloseTo(2 - 4.8);
    expect(out.position[2]).toBeCloseTo(10);
  });

  test('follows the heading (counter-clockwise yaw 90 degrees faces -X) and the pitch', () => {
    const out = thirdPersonPose(
      params,
      open,
      scratch(),
      { elevation: -0.5, eye: [0, 0, 10], pos: 1, yaw: Math.PI / 2 },
      pose()
    );

    // Looking down 0.5 rad towards -X: the camera is behind (+X) and above.
    expect(out.forward[0]).toBeCloseTo(-Math.cos(0.5));
    expect(out.forward[2]).toBeCloseTo(-Math.sin(0.5));
    expect(out.position[0]).toBeCloseTo(4.8 * Math.cos(0.5));
    expect(out.position[2]).toBeCloseTo(10 + 4.8 * Math.sin(0.5));
  });

  test('pos 0 is the eye (first person)', () => {
    const out = thirdPersonPose(
      params,
      open,
      scratch(),
      { elevation: 0.3, eye: [3, 4, 5], pos: 0, yaw: 1 },
      pose()
    );

    expect(out.position).toEqual([3, 4, 5]);
  });

  test('the transition scales the distance by pos', () => {
    const out = thirdPersonPose(
      params,
      open,
      scratch(),
      { elevation: 0, eye: [0, 0, 0], pos: 0.5, yaw: 0 },
      pose()
    );

    expect(out.position[1]).toBeCloseTo(-2.4);
  });

  test('a hit pulls the camera in: newPos = t - (-dot / |vec|) * 0.1 (bin:0x4bd0ff)', () => {
    // vec = (0, -4.8, 0) against a wall facing +Y: -dot / |vec| = 1, adj = 0.1, newPos = 0.4.
    const out = thirdPersonPose(
      params,
      wall(0.5, [0, 1, 0]),
      scratch(),
      { elevation: 0, eye: [0, 0, 0], pos: 1, yaw: 0 },
      pose()
    );

    expect(out.position[1]).toBeCloseTo(-4.8 * 0.4);
  });

  test('a hit at or below the adjustment puts the camera on the eye', () => {
    const out = thirdPersonPose(
      params,
      wall(0.05, [0, 1, 0]),
      scratch(),
      { elevation: 0, eye: [7, 8, 9], pos: 1, yaw: 0 },
      pose()
    );

    expect(out.position).toEqual([7, 8, 9]);
  });
});

describe('orbit', () => {
  test('sits max - min = 16 behind the centre along its forward vector (singlecannon.cs:110-111)', () => {
    const out = orbitPose(
      params,
      open,
      scratch(),
      { center: [5, 5, 5], distance: 16, elevation: 0, yaw: 0 },
      pose()
    );

    expect(out.position[1]).toBeCloseTo(5 - 16);
    expect(out.forward[1]).toBeCloseTo(1);
  });

  test('a wall facing the camera stops it at dot(centre - hit, dir) - radius / dot', () => {
    // Ray length 2.5 * 16 = 40; hit at t = 0.1 is 4 behind; the wall faces +Y (dot = dir . n = 1).
    const out = orbitPose(
      params,
      wall(0.1, [0, 1, 0]),
      scratch(),
      { center: [0, 0, 0], distance: 16, elevation: 0, yaw: 0 },
      pose()
    );

    expect(out.position[1]).toBeCloseTo(-(4 - 0.05));
  });

  test('a wall seen edge on does not pull the camera in', () => {
    const out = orbitPose(
      params,
      wall(0.1, [1, 0, 0]),
      scratch(),
      { center: [0, 0, 0], distance: 16, elevation: 0, yaw: 0 },
      pose()
    );

    expect(out.position[1]).toBeCloseTo(-16);
  });
});

describe('look routing', () => {
  const bot = { id: 1, kind: 'bot', pitch: 0.2 } as const;

  test('the mouse turns the bot, in the Move signs of the original (right is positive yaw, down is positive pitch; T-152)', () => {
    const rig = createCameraRig(params);

    expect(rig.route(bot, { pitch: 0.01, yaw: 0.02 }, false)).toEqual({
      pitch: 0.01,
      yaw: 0.02
    });
  });

  test('free look turns the head only, clamped to maxFreelookAngle and the look limits', () => {
    const rig = createCameraRig(params);

    for (let tick = 0; tick < 5; tick += 1) {
      expect(rig.route(bot, { pitch: 1, yaw: 2 }, true)).toEqual({
        pitch: 0,
        yaw: 0
      });
    }

    expect(rig.headYaw(1)).toBe(-MAX_FREELOOK);
    expect(rig.eyeElevation(1)).toBe(-LOOK_LIMIT);
  });

  test('the head comes back by half each tick when free look ends', () => {
    const rig = createCameraRig(params);

    rig.route(bot, { pitch: 0, yaw: -1 }, true);
    expect(rig.headYaw(1)).toBeCloseTo(1);
    rig.route(bot, { pitch: 0, yaw: 0 }, false);
    expect(rig.headYaw(1)).toBeCloseTo(0.5);
    rig.route(bot, { pitch: 0, yaw: 0 }, false);
    expect(rig.headYaw(1)).toBeCloseTo(0.25);
  });

  test('the eye elevation follows the aim half way each tick', () => {
    const rig = createCameraRig(params);

    rig.route(bot, { pitch: 0, yaw: 0 }, false);
    expect(rig.eyeElevation(1)).toBeCloseTo(0.2);
    rig.route({ ...bot, pitch: 0.6 }, { pitch: 0, yaw: 0 }, false);
    expect(rig.eyeElevation(1)).toBeCloseTo(0.4);
  });

  test('the orbit camera takes the mouse and the bot gets none', () => {
    const rig = createCameraRig(params);
    const shell = { id: 9, kind: 'other', pitch: 0 } as const;

    expect(rig.route(shell, { pitch: 0.1, yaw: 0.3 }, false)).toEqual({
      pitch: 0,
      yaw: 0
    });
    expect(rig.orbit.yaw).toBeCloseTo(-0.3);
    expect(rig.orbit.elevation).toBeCloseTo(-0.1);
    // A new projectile starts again from the level view.
    rig.route({ ...shell, id: 10 }, { pitch: 0, yaw: 0 }, false);
    expect(rig.orbit).toEqual({ elevation: 0, yaw: 0 });
  });

  test('first person switches camera distance on a move and leaves look routed to the bot', () => {
    const rig = createCameraRig(params);
    const look = { pitch: 0.08, yaw: 0.2 };

    expect(rig.pos()).toBe(1);
    expect(rig.route(bot, look, false, true)).toBe(look);
    expect(rig.pos()).toBe(0);
    expect(rig.eyeElevation(1)).toBeCloseTo(0.16, 12);
    rig.route(bot, look, false);
    expect(rig.pos()).toBe(1);
  });

  test('the blimp hold interpolates in both directions and saturates after sixteen moves', () => {
    const rig = createCameraRig(params);
    const look = { pitch: 0, yaw: 0 };

    rig.sampleInput.alpha = 0.5;
    expect(rig.route(bot, look, false, false, true)).toBe(look);
    expect(rig.sample()[SAMPLE_BLIMP]).toBeCloseTo(0.032, 7);
    rig.route(bot, look, false);
    expect(rig.sample()[SAMPLE_BLIMP]).toBeCloseTo(0.032, 7);
    rig.sampleInput.alpha = 1;
    expect(rig.sample()[SAMPLE_BLIMP]).toBe(0);

    for (let turn = 0; turn < 15; turn += 1) {
      rig.route(bot, look, false, false, true);
    }

    expect(rig.sample()[SAMPLE_BLIMP]).toBeCloseTo(0.96, 6);
    rig.route(bot, look, false, false, true);
    expect(rig.sample()[SAMPLE_BLIMP]).toBe(1);
  });

  test('switching robots cuts to each robot’s own blimp state', () => {
    const rig = createCameraRig(params);
    const other = { ...bot, id: 2 };
    const look = { pitch: 0, yaw: 0 };

    rig.route(bot, look, false, false, true);
    rig.attach(other);
    expect(rig.sample()[SAMPLE_BLIMP]).toBe(0);
    rig.attach(bot);
    expect(rig.sample()[SAMPLE_BLIMP]).toBe(params.blimpStep);
  });
});

describe('the camera over one shot (T-167)', () => {
  test('bot, then the projectile, then its impact point until nextTurn, then the bot', () => {
    const director = createCameraDirector();
    // [projectile followed (-1 none), phase, expected mode]: `weapon.cs:172` hands over after 800 ms, `weapon.cs:224`
    // holds the point after the removal through `endTurn` (+ endTurnTime) and `nextTurn` (+ turnEnd), `game.cs:195`.
    const steps = [
      [-1, 'active', 'bot'],
      [-1, 'releasing', 'botOrbit'],
      [-1, 'flying', 'botOrbit'],
      [7, 'flying', 'object'],
      [7, 'flying', 'object'],
      [-1, 'flying', 'point'],
      [-1, 'ending', 'point'],
      [-1, 'ending', 'point'],
      [-1, 'starting', 'bot'],
      [-1, 'active', 'bot']
    ] as const;

    for (const [projectile, phase, mode] of steps) {
      expect(director.update(projectile, phase)).toBe(mode);
    }
  });

  test('the orbit on the bot starts at onStartFire, holds through endTurn when no projectile follows, and ends at nextTurn (T-170)', () => {
    const director = createCameraDirector();

    for (const [phase, mode] of [
      ['active', 'bot'],
      ['releasing', 'botOrbit'],
      ['flying', 'botOrbit'],
      ['ending', 'botOrbit'],
      ['starting', 'bot']
    ] as const) {
      expect(director.update(-1, phase)).toBe(mode);
    }
    // A clock-out `endTurn` with the bot still controlled refocuses it (`game.cs:346-351`): the orbit, from `ending`.
    expect(director.update(-1, 'active')).toBe('bot');
    expect(director.update(-1, 'ending')).toBe('botOrbit');
  });

  test('the item endTurn spawned takes the camera from endTurn to nextTurn; with no item the point stays (T-170)', () => {
    const director = createCameraDirector();

    director.update(7, 'flying');
    director.markSim(1, 2, 3);
    expect(director.update(-1, 'flying')).toBe('point');
    // `respawnItems` -> `focusAllClients`: the sim names the item in the phase `ending` (`game.cs:339`, `:1572`).
    expect(director.update(-1, 'ending', 12)).toBe('item');
    expect(director.heldId()).toBe(12);
    // Picked up meanwhile: the orbit stays until `nextTurn`.
    expect(director.update(-1, 'ending')).toBe('item');
    expect(director.heldId()).toBe(12);
    expect(director.update(-1, 'starting')).toBe('bot');

    const none = createCameraDirector();

    none.update(7, 'flying');
    none.update(-1, 'flying');
    expect(none.update(-1, 'ending')).toBe('point');
    expect(none.center).toEqual([0, 0, 0]);
  });

  test('the point keeps the last place of the projectile and the hold ends with the match', () => {
    const director = createCameraDirector();

    director.update(3, 'flying');
    director.remember(10, 20, 30);
    // The point is the last simulated place, not the lagging mesh (original: `mPosition` is the final `getPosition`).
    director.markSim(11, 21, 31);
    expect(director.update(-1, 'flying')).toBe('point');
    expect(director.center).toEqual([11, 21, 31]);
    expect(director.heldId()).toBe(3);
    expect(director.update(-1, 'over')).toBe('bot');
    expect(director.heldId()).toBe(-1);
  });

  test('an orbit starts along the target start angles and keeps them across the hold', () => {
    const rig = createCameraRig(params);
    const target = {
      id: 4,
      kind: 'other',
      pitch: 0,
      start: { elevation: -0.6, yaw: 1.2 }
    } as const;

    rig.route(target, { pitch: 0, yaw: 0 }, false);
    expect(rig.orbit).toEqual({ elevation: -0.6, yaw: 1.2 });
    rig.route(target, { pitch: 0.1, yaw: 0 }, false);
    expect(rig.orbit.elevation).toBeCloseTo(-0.7);
  });

  test('the orbit angles interpolate between ticks and cut at a new orbit (T-182)', () => {
    const rig = createCameraRig(params);
    const a = {
      id: 4,
      kind: 'other',
      pitch: 0,
      start: { elevation: -0.6, yaw: 1.2 }
    } as const;

    rig.route(a, { pitch: 0, yaw: 0 }, false);
    // A cut: every alpha gives the start angles, no sweep from the old (zero) angles.
    expect(rig.orbitYaw(0)).toBe(1.2);
    expect(rig.orbitYaw(0.5)).toBe(1.2);
    expect(rig.orbitElevation(0.5)).toBe(-0.6);

    rig.route(a, { pitch: 0.2, yaw: -0.4 }, false);
    expect(rig.orbitYaw(0)).toBeCloseTo(1.2);
    expect(rig.orbitYaw(0.5)).toBeCloseTo(1.4);
    expect(rig.orbitYaw(1)).toBeCloseTo(1.6);
    expect(rig.orbitElevation(0.5)).toBeCloseTo(-0.7);

    // The angles are never wrapped, so a step across 2 pi is a plain lerp of the stored values.
    rig.route(
      { ...a, id: 5, start: { elevation: 0, yaw: 6.2 } },
      { pitch: 0, yaw: 0 },
      false
    );
    rig.route(
      { ...a, id: 5, start: { elevation: 0, yaw: 6.2 } },
      { pitch: 0, yaw: 0.4 },
      false
    );
    expect(rig.orbitYaw(0.5)).toBeCloseTo(6.0);

    // Another target: cut again.
    rig.route(
      { ...a, id: 6, start: { elevation: 0.3, yaw: 2 } },
      { pitch: 0, yaw: 0 },
      false
    );
    expect(rig.orbitYaw(0.5)).toBe(2);
  });
});

describe('the bot and item orbits (T-170)', () => {
  test('the bot orbit starts at -mRot.x = aim - 0.1 (measured -0.2499 for aim 0.35) and takes the mouse', () => {
    const rig = createCameraRig(params);
    // Original `mRot.x` -0.2499 = -aim 0.35 + `cameraRotOffset` 0.1 (`work/t-169/run-b` F0, `player.cs:736`); the port's elevation is -mRot.x.
    const target = {
      follow: true,
      id: 2,
      kind: 'other',
      pitch: 0,
      start: { elevation: 0.35 - params.botOrbitRotPitch, yaw: 0.3 }
    } as const;

    rig.route(target, { pitch: 0, yaw: 0 }, false);
    expect((-rig.orbit.elevation * 180) / Math.PI).toBeCloseTo(
      (-0.2499 * 180) / Math.PI,
      0
    );
    expect(Math.abs(rig.orbit.elevation - 0.2499)).toBeLessThan(
      (1 * Math.PI) / 180
    );
    // The mouse turns it: 0.005 rad per pixel, and the bot gets no move (the camera is the control object).
    expect(rig.route(target, { pitch: 0, yaw: 100 * 0.005 }, false)).toEqual({
      pitch: 0,
      yaw: 0
    });
    expect(rig.orbit.yaw).toBeCloseTo(0.3 - 0.5);
  });

  test('the item orbit sits 8 - 0.2 = 7.8 away, 0.5 rad above the item looking down (measured, run-b H3)', () => {
    const out = orbitPose(
      params,
      open,
      scratch(),
      {
        center: [75.632, -293.097, 68.136],
        distance: params.itemMaxDist - params.itemMinDist,
        elevation: -params.itemRotPitch,
        yaw: 0
      },
      pose()
    );

    // Measured view position (75.632, -299.943, 71.876).
    expect(out.position[0]).toBeCloseTo(75.632, 2);
    expect(out.position[1]).toBeCloseTo(-299.943, 2);
    expect(out.position[2]).toBeCloseTo(71.876, 2);
  });
});

describe('the orbit orientation (T-169, measured on the original)', () => {
  /** The original's mouse step: 0.005 rad per pixel (`getMouseAdjustAmount`), as the sim hands it over. */
  const PX = 0.005;
  /** An orbit target at the given start angles. */
  const object = (yaw: number, elevation: number, follow = true) =>
    ({
      follow,
      id: 4,
      kind: 'other',
      pitch: 0,
      start: { elevation, yaw }
    }) as const;
  const idle = { pitch: 0, yaw: 0 };

  test('mouse moves add exactly 0.005 rad per pixel in mode 2 and in mode 3 (work/t-169/run-b, stops F1..H3)', () => {
    const rig = createCameraRig(params);

    // Original: `mRot.z` -0.0459 at the hand-over, +200 px -> 0.9541, -400 px -> -1.0458 (a turn right is positive there;
    // the port's yaw is counter-clockwise, so it is the negative); `mRot.x` 0.0131 + 100 px -> 0.5131 (down is positive).
    rig.route(object(0.0459, -0.0131), idle, false);
    rig.route(object(0.0459, -0.0131), { pitch: 0, yaw: 200 * PX }, false);
    expect(-rig.orbit.yaw).toBeCloseTo(0.9541, 3);
    rig.route(object(0.0459, -0.0131), { pitch: 0, yaw: -400 * PX }, false);
    expect(-rig.orbit.yaw).toBeCloseTo(-1.0458, 3);
    rig.route(object(0.0459, -0.0131), { pitch: 100 * PX, yaw: 0 }, false);
    expect(-rig.orbit.elevation).toBeCloseTo(0.5131, 3);
    // The point mode takes the same deltas and its rotation never follows (stops H0..H3).
    rig.route(object(0.5, 0.5, false), { pitch: 0, yaw: 200 * PX }, false);
    expect(-rig.orbit.yaw).toBeCloseTo(-0.0458, 3);
  });

  test('the pitch stops at 1.3962 (bin:0x721fa8, bin:0x47ab39)', () => {
    const rig = createCameraRig(params);

    rig.route(object(0, 0), idle, false);
    rig.route(object(0, 0), { pitch: -10, yaw: 0 }, false);
    expect(rig.orbit.elevation).toBeCloseTo(1.3962, 3);
    rig.route(object(0, 0), { pitch: 10, yaw: 0 }, false);
    expect(rig.orbit.elevation).toBeCloseTo(-1.3962, 3);
  });

  test('in mode 2 the heading follows the object by 0.2 per tick while the mouse is idle (run-c, F0..F3)', () => {
    const rig = createCameraRig(params);

    rig.route(object(0, 0), idle, false);
    rig.route(object(1, -1), idle, false);
    expect(rig.orbit.yaw).toBeCloseTo(0.2);
    expect(rig.orbit.elevation).toBeCloseTo(-0.2);
    rig.route(object(1, -1), idle, false);
    expect(rig.orbit.yaw).toBeCloseTo(0.36);
  });

  test('a mouse move stops the follow for 156 idle ticks, then it resumes (bin:0x47abf4, 0x9c)', () => {
    const rig = createCameraRig(params);

    rig.route(object(0, 0), idle, false);
    rig.route(object(0, 0), { pitch: 0, yaw: PX }, false);
    const held = rig.orbit.yaw;

    for (let tick = 0; tick < 156; tick += 1) {
      rig.route(object(2, 0), idle, false);
    }

    expect(rig.orbit.yaw).toBe(held);
    rig.route(object(2, 0), idle, false);
    expect(rig.orbit.yaw).toBeGreaterThan(held);
  });

  test('the point mode keeps the last rotation with no mouse (run-c, H0..H2)', () => {
    const rig = createCameraRig(params);

    rig.route(object(0.2, -0.6), idle, false);

    const kept = { ...rig.orbit };

    for (let tick = 0; tick < 300; tick += 1) {
      rig.route(object(0.9, 0.9, false), idle, false);
    }

    expect(rig.orbit).toEqual(kept);
  });
});

describe('a waiting client (T-178, docs/research/waiting-player.md)', () => {
  test('orbits the acting bot from the turn start; the own turn is the chase camera; the shot keeps the orbit', () => {
    const director = createCameraDirector();

    expect(director.update(-1, 'pending', -1, false)).toBe('botOrbit');
    expect(director.update(-1, 'starting', -1, true)).toBe('botOrbit');
    expect(director.update(-1, 'active', -1, true)).toBe('botOrbit');
    expect(director.update(-1, 'releasing', -1, true)).toBe('botOrbit');
    expect(director.update(5, 'flying', -1, true)).toBe('object');
    expect(director.update(-1, 'starting', -1, false)).toBe('bot');
    expect(director.update(-1, 'active', -1, false)).toBe('bot');
    expect(director.update(-1, 'starting', -1, true)).toBe('botOrbit');
  });

  test('free look moves nothing: the rig routes no look and keeps its head', () => {
    const rig = createCameraRig(params);
    const orbitTarget = {
      follow: true,
      id: 1,
      kind: 'other',
      pitch: 0
    } as const;

    rig.route({ id: 1, kind: 'bot', pitch: 0.2 }, { pitch: 0, yaw: 0 }, false);
    const head = [rig.headYaw(1), rig.eyeElevation(1)];

    expect(rig.route(orbitTarget, { pitch: 0.1, yaw: 0.2 }, true)).toEqual({
      pitch: 0,
      yaw: 0
    });
    expect([rig.headYaw(1), rig.eyeElevation(1)]).toEqual(head);
    expect(rig.orbit.yaw).toBeCloseTo(-0.2);
  });
});

describe('the mode readout across a turn hand-over (T-188)', () => {
  test('mode, phase and turn client come from the same snapshot until the rig reads the next one', () => {
    const director = createCameraDirector();
    const readout = createModeReadout();
    // The snapshot the rig reads each tick: [phase, turn client]; `latest` may already hold a newer one between draws.
    /** One rig read of a snapshot. */
    const read = (phase: string, turnClient: number) => {
      readout.record(
        director.update(-1, phase, -1, turnClient !== 0),
        phase,
        turnClient
      );
    };

    read('flying', 1);
    expect([readout.mode(), readout.phase(), readout.turnClient()]).toEqual([
      'botOrbit',
      'flying',
      1
    ]);
    // Client 0 (the local one) gets the turn: the newer snapshot is not in the readout until it is read.
    expect([readout.mode(), readout.phase(), readout.turnClient()]).toEqual([
      'botOrbit',
      'flying',
      1
    ]);
    read('starting', 0);
    expect([readout.mode(), readout.phase(), readout.turnClient()]).toEqual([
      'bot',
      'starting',
      0
    ]);
  });
});

describe('rig.sample (T-331)', () => {
  test('writes the same values as the getters', () => {
    const rig = createCameraRig(params);

    rig.route(
      { id: 1, kind: 'bot', pitch: 0.3 },
      { pitch: 0.1, yaw: 0.2 },
      true
    );
    rig.sampleInput.alpha = 0.4;

    const cells = rig.sample();

    expect(cells[SAMPLE_EYE_ELEVATION]).toBe(rig.eyeElevation(0.4));
    expect(cells[SAMPLE_HEAD_YAW]).toBe(rig.headYaw(0.4));
    expect(cells[SAMPLE_ORBIT_ELEVATION]).toBe(rig.orbitElevation(0.4));
    expect(cells[SAMPLE_ORBIT_YAW]).toBe(rig.orbitYaw(0.4));
    expect(cells[SAMPLE_POS]).toBe(rig.pos());
  });
});

// spec: docs/specs/game/engine/camera-rigs.md#the-contract
describe('the match rig (T-385)', () => {
  /** The local client of a networked match. */
  const twoIsLocal = () => 2;

  type Size = {
    deviceHeight: number;
    deviceWidth: number;
  };

  /** Everything a rig reads, with the calls it makes recorded. */
  const build = (
    overrides: {
      firstPerson?: boolean;
      localClient?: () => null | number;
      noParser?: boolean;
      ownsLook?: (client: null | number) => boolean;
      params?: CameraParams;
      pending?: { pitch: number; yaw: number };
    } = {}
  ) => {
    const pending = overrides.pending;
    const camera = new PerspectiveCamera(60, 1, 0.1, 500);
    const view = {
      blimp: false,
      firstPerson: overrides.firstPerson ?? false,
      fov: 60,
      freeLook: false
    };
    const size: Size = { deviceHeight: 540, deviceWidth: 960 };
    const viewportListeners = new Set<() => void>();
    const holders = new Map<number, Object3D>();
    const asked: number[] = [];
    const shaken: PerspectiveCamera[] = [];
    const lens: number[] = [];
    let unsubscribed = 0;
    const rig = createMatchRig({
      camera,
      controls: {
        ...(pending === undefined
          ? {}
          : {
              /** Current unconsumed test input. */
              pendingLook: () => pending
            }),
        /** Records the current FOV delivered to device input. */
        setCameraFov: (fov) => lens.push(fov),
        /** The key and mouse view. */
        view: () => view
      },
      /** The driver's holder of an id, recording the asks. */
      holderOf: (id) => {
        asked.push(id);

        return holders.get(id);
      },
      /** A local match unless a test names its client. */
      localClient: overrides.localClient ?? (() => null),
      maxFrameMs: 250,
      ownsLook: overrides.ownsLook,
      params: overrides.params ?? params,
      parseDevCamera: overrides.noParser === true ? undefined : parseDevCamera,
      rayCast: open,
      /** Records the shake. */
      shake: (shaking) => {
        shaken.push(shaking);
      },
      viewport: {
        /** The measured size. */
        current: () => ({ ...size, cssHeight: 0, cssWidth: 0, dpr: 1 }),
        /** Keeps the listener, counts the removals. */
        subscribe: (listener) => {
          viewportListeners.add(listener);

          return () => {
            unsubscribed += 1;
            viewportListeners.delete(listener);
          };
        }
      }
    });

    return {
      asked,
      camera,
      holders,
      lens,
      rig,
      shaken,
      size,
      /** How many times the viewport subscription was removed. */
      unsubscribed: () => unsubscribed,
      view,
      /** The viewport notifies. */
      viewportChanged: () => {
        for (const listener of [...viewportListeners]) listener();
      },
      viewportListeners
    };
  };

  /** A frame whose `deltaS` throws: the rig must read the loop's cell. */
  const frameOf = (seconds: number): FrameInfo => {
    const time = new Float64Array(2);

    time[0] = seconds;

    return {
      /** Must not be read. */
      get deltaS(): number {
        throw new Error('read deltaS instead of the cell');
      },
      elapsedS: 0,
      frame: 0,
      time
    };
  };

  /** A bot holder with an `Eye` node, at a scene place. */
  const botHolder = () => {
    const holder = new Object3D();
    const eye = new Object3D();

    eye.name = 'Eye';
    eye.position.set(0, 1.5, 0);
    holder.add(eye);
    holder.position.set(10, 2, -20);
    holder.rotation.y = 0.5;
    holder.updateMatrixWorld(true);

    return holder;
  };

  /** A snapshot following one entity. */
  const snapshotOf = (
    follow: null | number,
    entities: unknown[],
    phase = 'active',
    alpha = 1,
    turnClient: null | number = null,
    turnNum = 1
  ) =>
    ({
      alpha,
      camera: { follow },
      entities,
      hud: { phase, turnClient, turnNum }
    }) as unknown as RenderSnapshot;
  const bot = {
    curr: { pitch: 0.3, position: [0, 0, 0], yaw: 0.5 },
    id: 1,
    kind: 'bot'
  };
  /** A Torque forward vector in scene axes. */
  const sceneForward = (forward: Vec3): Vec3 => [
    forward[0],
    forward[2],
    -forward[1]
  ];

  // spec: docs/specs/game/engine/camera-rigs.md#local-mouse-look
  test('pending look clamps the eye, reverses before the tick and respects the camera lever', () => {
    const pending = { pitch: 0, yaw: 0 };
    const liveParams = { ...params };
    const { camera, holders, rig } = build({ params: liveParams, pending });
    holders.set(1, botHolder());
    const entity = { ...bot, life: 'alive', prev: bot.curr };
    const snapshot = snapshotOf(1, [entity]);
    rig.frame(snapshot);
    const base = camera.quaternion.clone();
    pending.pitch = 2;
    pending.yaw = 0.1;
    rig.frame(snapshot);
    const dir = camera.getWorldDirection(new Vector3());
    expect(Math.asin(dir.y)).toBeCloseTo(-LOOK_LIMIT);
    expect(camera.quaternion.equals(base)).toBe(false);
    liveParams.immediateLook = false;
    rig.frame(snapshot);
    expect(camera.quaternion.angleTo(base)).toBeCloseTo(0);
    liveParams.immediateLook = true;
    pending.pitch = 0;
    pending.yaw = 0;
    rig.frame(snapshot);
    expect(camera.quaternion.angleTo(base)).toBeCloseTo(0);
  });

  test('orbit and free look preview local movement up to their clamps', () => {
    const pending = { pitch: -3, yaw: 4 };
    const { camera, holders, rig, view } = build({ pending });
    holders.set(1, botHolder());
    const entity = { ...bot, life: 'alive', prev: bot.curr };
    const forward = new Vector3();
    rig.frame(snapshotOf(1, [entity], 'pending'));
    expect(Math.asin(camera.getWorldDirection(forward).y)).toBeCloseTo(
      ORBIT_MAX_PITCH
    );
    view.freeLook = true;
    rig.frame(snapshotOf(1, [entity]));
    camera.getWorldDirection(forward);
    expect(Math.asin(forward.y)).toBeCloseTo(LOOK_LIMIT);
    expect(Math.atan2(forward.x, -forward.z)).toBeCloseTo(
      MAX_FREELOOK - bot.curr.yaw
    );
  });

  // Mutations: replace ownsLook with true (CPU or spectator), or !waitingClient with true (other seat).
  test.each(['CPU', 'spectator', 'other seat'])(
    '%s has no pending look',
    (role) => {
      const pending = { pitch: 0, yaw: 0 };
      const { camera, holders, rig } = build({
        /** The remote turn belongs to seat 1. */
        localClient: () => (role === 'other seat' ? 2 : null),
        /** Seat 2 is the human in the CPU fixture. The spectator owns no seat. */
        ownsLook: (client) =>
          role === 'other seat' || (role === 'CPU' && client === 2),
        pending
      });
      holders.set(1, botHolder());
      const entity = { ...bot, life: 'alive', prev: bot.curr };
      const snapshot = snapshotOf(1, [entity], 'active', 0.3, 1);
      rig.frame(snapshot);
      const baseline = camera.quaternion.clone();
      pending.yaw = 0.25;
      pending.pitch = 0.2;
      rig.frame(snapshot);
      expect(camera.quaternion.angleTo(baseline)).toBeCloseTo(0, 7);
    }
  );

  // Mutations: drop the state.orbit.yaw reconcile or accept every routed.tick as a match.
  test.each([
    [4, 1],
    [5, 0.25]
  ])('orbit at tick %i uses the matching Move only', (tick, fraction) => {
    const pending = { pitch: 0, yaw: 0 };
    const { camera, holders, rig } = build({ pending });
    holders.set(1, botHolder());
    const snapshot = { ...snapshotOf(1, [bot], 'releasing', 0.25), tick: 3 };
    rig.routeLook(snapshot, { pitch: 0.1, yaw: 0.4 });
    rig.frame({ ...snapshot, tick });
    const forward = camera.getWorldDirection(new Vector3());
    expect(Math.atan2(-forward.x, -forward.z)).toBeCloseTo(
      bot.curr.yaw - 0.4 * fraction,
      7
    );
  });

  // Mutation: drop the interpolated freePitch return. Both components start at the last
  // draw on release, including a pending mouse Move that body control will consume next tick.
  test.each([0.03, 0.37, 0.59])(
    'free-look release at alpha %f holds until the decay tick',
    (alpha) => {
      const pending = { pitch: 0, yaw: 0 };
      const { camera, holders, rig, view } = build({ pending });
      const holder = botHolder();
      holders.set(1, holder);
      const entity = { ...bot, life: 'alive', prev: bot.curr };
      const snapshot = { ...snapshotOf(1, [entity], 'active', alpha), tick: 2 };
      view.freeLook = true;
      rig.routeLook({ ...snapshot, tick: 1 }, { pitch: 0.2, yaw: 0.4 });
      pending.pitch = quantiseAngle(0.01);
      pending.yaw = quantiseAngle(0.02);
      rig.frame(snapshot);
      const held = camera.quaternion.clone();
      view.freeLook = false;
      rig.frame({ ...snapshot, alpha: alpha + 0.1 });
      expect(camera.quaternion.angleTo(held)).toBeLessThan(1e-7);
      rig.routeLook(snapshot, pending);
      const yaw = bot.curr.yaw - quantiseAngle(pending.yaw);
      const pitch = bot.curr.pitch - quantiseAngle(pending.pitch);
      pending.yaw = 0;
      pending.pitch = 0;
      holder.rotation.y = bot.curr.yaw + (yaw - bot.curr.yaw) * alpha;
      rig.frame({
        ...snapshotOf(
          1,
          [{ ...entity, curr: { ...entity.curr, pitch, yaw } }],
          'active',
          alpha
        ),
        tick: 3
      });
      const forward = camera.getWorldDirection(new Vector3());
      expect(Math.asin(forward.y)).toBeCloseTo(
        pitch - 0.2 * (1 - params.headDecay * alpha),
        4
      );
      expect(Math.atan2(-forward.x, -forward.z)).toBeCloseTo(
        yaw - 0.4 * (1 - (1 - params.headDecay) * alpha),
        4
      );
    }
  );

  test('releasing against the free-look clamps preserves the last drawn pose', () => {
    const pending = { pitch: 0.3, yaw: 0.4 };
    const { camera, holders, rig, view } = build({ pending });
    holders.set(1, botHolder());
    const entity = { ...bot, life: 'alive', prev: bot.curr };
    const snapshot = { ...snapshotOf(1, [entity], 'active', 0.59), tick: 7 };
    view.freeLook = true;
    rig.routeLook({ ...snapshot, tick: 6 }, { pitch: 2, yaw: 3 });
    rig.frame(snapshot);
    const direction = camera.getWorldDirection(new Vector3());
    expect(Math.asin(direction.y)).toBeCloseTo(-LOOK_LIMIT, 7);
    expect(Math.atan2(-direction.x, -direction.z)).toBeCloseTo(
      bot.curr.yaw - MAX_FREELOOK,
      7
    );
    const held = camera.quaternion.clone();
    view.freeLook = false;
    rig.frame({ ...snapshot, alpha: 0.85 });
    expect(camera.quaternion.angleTo(held)).toBeLessThan(1e-7);
  });

  // Mutations: replace snapshot.alpha with 1 in the release yaw or pitch correction.
  // Input beyond a head clamp makes both corrections nonzero on the first decay tick.
  test.each(['yaw', 'pitch'])(
    'the clamped %s offset returns at the draw fraction',
    (axis) => {
      const pending = { pitch: 0.3, yaw: 0.4 };
      const { camera, holders, rig, view } = build({ pending });
      const holder = botHolder();
      holders.set(1, holder);
      const entity = { ...bot, life: 'alive', prev: bot.curr };
      const before = { ...snapshotOf(1, [entity]), tick: 7 };
      view.freeLook = true;
      rig.routeLook({ ...before, tick: 6 }, { pitch: 2, yaw: 3 });
      rig.frame(before);
      const held = axis === 'yaw' ? bot.curr.yaw - MAX_FREELOOK : -LOOK_LIMIT;
      view.freeLook = false;
      rig.routeLook(before, pending);
      const yaw = bot.curr.yaw - quantiseAngle(pending.yaw);
      const pitch = bot.curr.pitch - quantiseAngle(pending.pitch);
      pending.pitch = 0;
      pending.yaw = 0;
      const body = axis === 'yaw' ? yaw : pitch;
      const retained = axis === 'yaw' ? params.headDecay : 1 - params.headDecay;
      const end = body + (held - body) * retained;
      for (const alpha of [0.1, 0.58, 0.9]) {
        holder.rotation.y = bot.curr.yaw + (yaw - bot.curr.yaw) * alpha;
        rig.frame({
          ...snapshotOf(
            1,
            [{ ...entity, curr: { ...bot.curr, pitch, yaw } }],
            'active',
            alpha
          ),
          tick: 8
        });
        const forward = camera.getWorldDirection(new Vector3());
        const drawn =
          axis === 'yaw'
            ? Math.atan2(-forward.x, -forward.z)
            : Math.asin(forward.y);
        expect(drawn).toBeCloseTo(held + (end - held) * alpha, 7);
      }
    }
  );

  // Mutation: remove release.held from headAlpha. A sub-tick key tap during a return
  // has a drawn free-look pose even though the last routed Move was a body Move.
  test('a free-look tap during decay releases from the eye just drawn', () => {
    const pending = { pitch: 0, yaw: 0 };
    const { camera, holders, rig, view } = build({ pending });
    holders.set(1, botHolder());
    const entity = { ...bot, life: 'alive', prev: bot.curr };
    const snapshot = { ...snapshotOf(1, [entity], 'active', 0.25), tick: 3 };
    view.freeLook = true;
    rig.routeLook({ ...snapshot, tick: 1 }, { pitch: 0.2, yaw: 0.4 });
    view.freeLook = false;
    rig.routeLook({ ...snapshot, tick: 2 }, pending);
    view.freeLook = true;
    rig.frame(snapshot);
    const held = camera.quaternion.clone();
    view.freeLook = false;
    rig.frame({ ...snapshot, alpha: 0.65 });
    expect(camera.quaternion.angleTo(held)).toBeLessThan(1e-7);
  });

  test('a point orbit keeps its mouse turn when simulation follow returns to the hidden bot', () => {
    const pending = { pitch: 0, yaw: 0 };
    const { camera, holders, rig } = build({ pending });
    holders.set(5, botHolder());
    const projectile = { ...bot, id: 5, kind: 'projectile' };
    const hidden = { ...bot, life: 'alive', opacity: 0, prev: bot.curr };
    rig.frame({ ...snapshotOf(5, [projectile], 'flying'), tick: 5 });
    const point = { ...snapshotOf(5, [], 'flying'), tick: 6 };
    rig.frame(point);
    const base = camera.getWorldDirection(new Vector3());
    const start = Math.atan2(-base.x, -base.z);
    rig.routeLook(point, { pitch: 0, yaw: 0.06 });
    for (const alpha of [0.12, 0.38, 0.64, 0.9]) {
      rig.frame({ ...snapshotOf(1, [hidden], 'flying', alpha), tick: 7 });
      expect(rig.readout.mode()).toBe('point');
      const forward = camera.getWorldDirection(new Vector3());
      expect(Math.atan2(-forward.x, -forward.z)).toBeCloseTo(
        start - 0.06 - pending.yaw,
        8
      );
      pending.yaw += 0.015;
    }
  });

  test.each([0, 35])(
    'a fading bot orbit keeps its accepted yaw when its centre moves %i units',
    (distance) => {
      const pending = { pitch: 0, yaw: 0.06 };
      const { camera, holders, rig } = build({ pending });
      holders.set(1, botHolder());
      const entity = { ...bot, life: 'alive', opacity: 0.04, prev: bot.curr };
      const before = { ...snapshotOf(1, [entity], 'releasing'), tick: 6 };
      rig.frame(before);
      const dir = camera.getWorldDirection(new Vector3());
      const heldYaw = Math.atan2(-dir.x, -dir.z);
      rig.routeLook(before, pending);
      pending.yaw = 0.015;
      const after = {
        ...entity,
        curr: { ...entity.curr, position: [distance, 0, 0] },
        opacity: 0
      };
      const snapshot = {
        ...snapshotOf(1, [after], 'releasing', 0.12),
        tick: 7
      };
      rig.frame(snapshot);
      camera.getWorldDirection(dir);
      const cutYaw = heldYaw - (distance === 0 ? pending.yaw : 0);
      expect(Math.atan2(-dir.x, -dir.z)).toBeCloseTo(cutYaw, 7);
      pending.yaw += 0.015;
      rig.frame({ ...snapshot, alpha: 0.38 });
      camera.getWorldDirection(dir);
      expect(Math.atan2(-dir.x, -dir.z)).toBeCloseTo(cutYaw - 0.015, 7);
    }
  );

  // The followed bot respawns or reaches the hidden tick of a teleport while mouse input is queued.
  test.each(['respawn', 'teleport'])(
    '%s relocation discards stale look and accepts the next mouse event',
    (cut) => {
      const pending = { pitch: 0.1, yaw: 0.2 };
      const liveParams = { ...params };
      const { camera, holders, rig } = build({ params: liveParams, pending });
      holders.set(1, botHolder());
      const entity = { ...bot, life: 'alive', opacity: 1, prev: bot.curr };
      const before = {
        ...entity,
        life: cut === 'respawn' ? 'destroyed' : 'alive'
      };
      rig.routeLook(
        { ...snapshotOf(1, [before]), tick: 6 },
        { pitch: 0, yaw: 0 }
      );
      const after = {
        ...entity,
        curr: { ...bot.curr, position: [35, 0, 0] },
        opacity: cut === 'teleport' ? 0 : 1
      };
      for (const alpha of [0.1, 0.8]) {
        const snapshot = {
          ...snapshotOf(1, [after], 'active', alpha),
          tick: 7
        };
        liveParams.immediateLook = false;
        rig.frame(snapshot);
        const ordinary = camera.quaternion.clone();
        liveParams.immediateLook = true;
        rig.frame(snapshot);
        expect(camera.quaternion.angleTo(ordinary)).toBeLessThan(1e-7);
        pending.yaw += 0.015;
        rig.frame(snapshot);
        expect(camera.quaternion.angleTo(ordinary)).toBeGreaterThan(0.01);
        pending.yaw -= 0.015;
      }
    }
  );

  test('a packed three-frame turn stays at the accepted body heading across the tick boundary', () => {
    const pending = { pitch: 0, yaw: quantiseAngle(0.03) };
    const { camera, holders, rig } = build({ pending });
    const holder = botHolder();
    holders.set(1, holder);
    const entity = { ...bot, life: 'alive', prev: bot.curr };
    const before = { ...snapshotOf(1, [entity], 'active', 0), tick: 3 };
    rig.frame(before);
    const base = camera.quaternion.clone();
    rig.routeLook(before, pending);
    const yaw = Math.fround(bot.curr.yaw - quantiseAngle(pending.yaw));
    pending.yaw = 0;
    rig.frame({
      ...snapshotOf(
        1,
        [{ ...entity, curr: { ...entity.curr, yaw } }],
        'active',
        0
      ),
      tick: 4
    });
    expect(camera.quaternion.angleTo(base)).toBeLessThan(0.000001);
  });

  test('a rejected body turn delegates heading to the interpolated holder', () => {
    const pending = { pitch: 0, yaw: 0 };
    const { camera, holders, rig } = build({ pending });
    holders.set(1, botHolder());
    const entity = { ...bot, life: 'alive', prev: bot.curr };
    const before = { ...snapshotOf(1, [entity], 'active', 0.25), tick: 20 };
    rig.frame(before);
    const base = camera.quaternion.clone();
    rig.routeLook(before, { pitch: 0, yaw: 0.2 });
    rig.frame({ ...before, tick: 21 });
    expect(camera.quaternion.angleTo(base)).toBeCloseTo(0);
    pending.yaw = 0.1;
    rig.frame(snapshotOf(1, [{ ...entity, life: 'dead' }]));
    expect(camera.quaternion.angleTo(base)).toBeCloseTo(0);
  });

  test('has the contract: camera, update, cut, onCameraChange, dispose', () => {
    const { camera, rig } = build();

    expect(rig.camera).toBe(camera);
    expect(typeof rig.update).toBe('function');
    expect(typeof rig.cut).toBe('function');
    expect(typeof rig.onCameraChange).toBe('function');
    expect(typeof rig.dispose).toBe('function');
  });

  test('zoom uses the frame delta cell and publishes the same FOV used for mouse input', () => {
    const { holders, lens, rig, view } = build();
    const snapshot = snapshotOf(1, [bot]);

    holders.set(1, botHolder());
    view.firstPerson = true;
    view.fov = 45;
    rig.update(frameOf(0.1));
    rig.frame(snapshot);
    expect(rig.applied.horizontal).toBe(81);
    expect(lens.at(-1)).toBe(81);
    rig.update(frameOf(10));
    rig.frame(snapshot);
    expect(rig.applied.horizontal).toBe(58.5);
    view.firstPerson = false;
    rig.update(frameOf(0.1));
    rig.frame(snapshot);
    expect(rig.applied.horizontal).toBe(67.5);
  });

  test('the final zoom step keeps its preference and clamps the lens to the camera minimum', () => {
    const { holders, lens, rig, view } = build();

    holders.set(1, botHolder());
    view.firstPerson = true;
    view.fov = 4.5;

    for (let frame = 0; frame < 4; frame += 1) {
      rig.update(frameOf(0.25));
    }

    rig.frame(snapshotOf(1, [bot]));
    expect(view.fov).toBe(4.5);
    expect(rig.applied.horizontal).toBe(5);
    expect(lens.at(-1)).toBe(5);
  });

  test('a cut snaps: the next draw shows the state, with no blend from the old pose', () => {
    const { rig, view } = build();
    const snapshot = snapshotOf(1, [bot], 'active', 0.5);

    rig.routeLook(snapshot, { pitch: 0, yaw: 0 });
    view.freeLook = true;
    rig.routeLook(snapshot, { pitch: 0.2, yaw: 0.4 });
    rig.routeLook(snapshot, { pitch: 0.2, yaw: 0.4 });
    rig.update(frameOf(0.01));
    expect(rig.state.headYaw(0.5)).not.toBe(rig.state.headYaw(1));
    expect(rig.state.pos()).toBeCloseTo(1, 12);

    view.firstPerson = true;
    rig.cut();

    expect(rig.state.headYaw(0.5)).toBe(rig.state.headYaw(1));
    expect(rig.state.eyeElevation(0.5)).toBe(rig.state.eyeElevation(1));
    expect(rig.state.orbitYaw(0.5)).toBe(rig.state.orbitYaw(1));
    expect(rig.state.pos()).toBe(0);

    view.firstPerson = false;
    rig.cut();
    expect(rig.state.pos()).toBe(1);
  });

  test('a cut snaps the orbit angles too', () => {
    const { rig } = build();
    const projectile = {
      curr: { pitch: 0.2, position: [0, 0, 0], yaw: 1 },
      id: 7,
      kind: 'projectile'
    };
    const snapshot = snapshotOf(7, [projectile], 'flying');

    rig.routeLook(snapshot, { pitch: 0, yaw: 0 });
    rig.routeLook(snapshot, { pitch: 0.1, yaw: 0.3 });
    expect(rig.state.orbitYaw(0.5)).not.toBe(rig.state.orbitYaw(1));
    rig.cut();
    expect(rig.state.orbitYaw(0.5)).toBe(rig.state.orbitYaw(1));
    expect(rig.state.orbitElevation(0.5)).toBe(rig.state.orbitElevation(1));
  });

  test('aspect and FOV follow a viewport change, and onCameraChange fires once per change', () => {
    const { camera, rig, size, viewportChanged } = build();
    let changes = 0;

    rig.onCameraChange(() => {
      changes += 1;
    });
    size.deviceHeight = 1000;
    size.deviceWidth = 2000;
    viewportChanged();

    expect(camera.aspect).toBe(2);
    expect(camera.fov).toBe(verticalFov(90, 2));
    expect(rig.applied.horizontal).toBe(90);
    expect(changes).toBe(1);

    // The same size again: nothing changed, nobody is told.
    viewportChanged();
    expect(changes).toBe(1);

    size.deviceWidth = 1000;
    viewportChanged();
    expect(camera.aspect).toBe(1);
    expect(changes).toBe(2);
  });

  test('a size not measured yet leaves the projection alone', () => {
    const { camera, rig, size, viewportChanged } = build();
    let changes = 0;

    rig.onCameraChange(() => {
      changes += 1;
    });
    size.deviceWidth = 0;
    viewportChanged();

    expect(camera.aspect).toBe(1);
    expect(changes).toBe(0);
  });

  test('an unsubscribed camera listener is not told', () => {
    const { rig, size, viewportChanged } = build();
    let changes = 0;
    const stop = rig.onCameraChange(() => {
      changes += 1;
    });

    stop();
    size.deviceWidth = 100;
    viewportChanged();
    expect(changes).toBe(0);
  });

  test('the zoomed FOV of first person is applied once and announced once', () => {
    const { camera, holders, rig, view } = build({
      params: { ...params, zoomSpeedMs: 0 }
    });
    const holder = botHolder();
    let changes = 0;

    holders.set(1, holder);
    rig.onCameraChange(() => {
      changes += 1;
    });
    const snapshot = snapshotOf(1, [bot]);

    rig.frame(snapshot);
    expect(changes).toBe(0);
    view.firstPerson = true;
    view.fov = 45;
    rig.update(frameOf(0.1));
    rig.frame(snapshot);
    expect(camera.fov).toBe(verticalFov(45, camera.aspect));
    expect(rig.applied.horizontal).toBe(45);
    expect(changes).toBe(1);
    rig.frame(snapshot);
    expect(changes).toBe(1);
  });

  test('the chase camera sits behind the eye along the aim, the first-person camera on it, read through holderOf', () => {
    const { asked, camera, holders, rig, view } = build();
    const holder = botHolder();

    holders.set(1, holder);

    const snapshot = snapshotOf(1, [bot]);

    rig.routeLook(snapshot, { pitch: 0, yaw: 0 });
    rig.frame(snapshot);
    expect(asked).toContain(1);

    const forward = forwardOf(0.5, 0.3, [0, 0, 0]);
    const eye: Vec3 = [10, 3.5, -20];
    const scene = sceneForward(forward);
    const behind = (params.botMaxDist - params.botMinDist) * 1;

    expect(camera.position.x).toBeCloseTo(eye[0] - scene[0] * behind, 9);
    expect(camera.position.y).toBeCloseTo(eye[1] - scene[1] * behind, 9);
    expect(camera.position.z).toBeCloseTo(eye[2] - scene[2] * behind, 9);
    const looked = camera.getWorldDirection(new PerspectiveCamera().position);

    expect(looked.x).toBeCloseTo(scene[0], 9);
    expect(looked.y).toBeCloseTo(scene[1], 9);
    expect(looked.z).toBeCloseTo(scene[2], 9);
    expect(holder.visible).toBe(true);

    view.firstPerson = true;
    rig.cut();
    rig.frame(snapshot);
    expect(camera.position.x).toBeCloseTo(eye[0], 9);
    expect(camera.position.y).toBeCloseTo(eye[1], 9);
    expect(camera.position.z).toBeCloseTo(eye[2], 9);
    // `renderFirstPerson = "0"`: the controlled bot is not drawn from its own eye.
    expect(holder.visible).toBe(false);
  });

  test('the chase camera aims along the body heading plus the head turn of free look', () => {
    const { camera, holders, rig, view } = build();

    holders.set(1, botHolder());

    const snapshot = snapshotOf(1, [bot]);

    rig.routeLook(snapshot, { pitch: 0, yaw: 0 });
    view.freeLook = true;
    rig.routeLook(snapshot, { pitch: 0, yaw: 0.4 });
    rig.frame(snapshot);

    const scene = sceneForward(forwardOf(0.5 - 0.4, 0.3, [0, 0, 0]));
    const looked = camera.getWorldDirection(new PerspectiveCamera().position);

    expect(looked.x).toBeCloseTo(scene[0], 9);
    expect(looked.z).toBeCloseTo(scene[2], 9);
  });

  test('the chase camera aims with the head turn blended at the snapshot fraction', () => {
    const { camera, holders, rig, view } = build();

    holders.set(1, botHolder());

    const rest = snapshotOf(1, [bot], 'active', 0.25);

    rig.routeLook(rest, { pitch: 0, yaw: 0 });
    // One free-look tick turns the head from 0 to -0.4: a quarter of the way is -0.1.
    view.freeLook = true;
    rig.routeLook(rest, { pitch: 0, yaw: 0.4 });
    rig.frame(rest);

    const scene = sceneForward(forwardOf(0.5 - 0.1, 0.3, [0, 0, 0]));
    const looked = camera.getWorldDirection(new PerspectiveCamera().position);

    expect(looked.x).toBeCloseTo(scene[0], 9);
    expect(looked.z).toBeCloseTo(scene[2], 9);
  });

  // INV-PLATFORM-007
  test.each([1, 2])(
    'the first chase draw of a new turn centers behind bot %i',
    (id) => {
      const { camera, holders, rig, view } = build();
      const oldHolder = botHolder();
      const newHolder = id === 1 ? oldHolder : botHolder();

      holders.set(1, oldHolder);
      holders.set(id, newHolder);
      view.freeLook = true;
      rig.routeLook(snapshotOf(1, [bot]), { pitch: -0.9, yaw: 0.5 });
      newHolder.rotation.y = -1.2;

      const next = { ...bot, curr: { ...bot.curr, pitch: 0, yaw: -1.2 }, id };

      // The render frame can see the new turn before the input tick does.
      rig.frame(snapshotOf(id, [next], 'starting', 0, null, 2));

      const forward = camera.getWorldDirection(new Vector3());
      const eye = new Vector3(10, 3.5, -20);
      const reach = params.botMaxDist - params.botMinDist;

      expect(forward.x).toBeCloseTo(-Math.sin(-1.2), 9);
      expect(forward.y).toBeCloseTo(0, 9);
      expect(forward.z).toBeCloseTo(-Math.cos(-1.2), 9);
      expect(
        camera.position.clone().addScaledVector(forward, reach).distanceTo(eye)
      ).toBeCloseTo(0, 9);
    }
  );

  // spec: docs/specs/game/engine/camera-rigs.md#the-ready-stage
  test('the ready stage frames the levelled bot from behind and takes no look, free look, blimp or first person', () => {
    const { camera, holders, rig, view } = build();
    const holder = botHolder();
    const aimed = { ...bot, curr: { ...bot.curr, pitch: 1.2 } };

    holders.set(1, holder);
    // The last turn ended looking up with the blimp held.
    view.blimp = true;

    for (let tick = 0; tick < 20; tick += 1) {
      rig.routeLook(snapshotOf(1, [aimed], 'active', 1, 0, 1), {
        pitch: 0,
        yaw: 0
      });
    }

    /** The blimp fraction at the end of the last tick. */
    const blimp = () => {
      rig.state.sampleInput.alpha = 1;

      return rig.state.sample()[SAMPLE_BLIMP];
    };

    expect(blimp()).toBe(1);

    // `nextTurn` levelled the aim (`turn.rs` `level_aim`).
    const levelled = { ...bot, curr: { ...bot.curr, pitch: 0 } };
    const ready = snapshotOf(1, [levelled], 'starting', 1, 0, 2);

    view.firstPerson = true;
    view.freeLook = true;

    for (let tick = 0; tick < 3; tick += 1) {
      expect(rig.routeLook(ready, { pitch: 0.3, yaw: 0.4 })).toEqual({
        pitch: 0,
        yaw: 0
      });
    }

    rig.frame(ready);

    const forward = camera.getWorldDirection(new Vector3());

    expect(rig.state.eyeElevation(1)).toBe(0);
    expect(rig.state.headYaw(1)).toBe(0);
    expect(blimp()).toBe(0);
    expect(rig.state.pos()).toBe(1);
    expect(forward.x).toBeCloseTo(-Math.sin(0.5), 9);
    expect(forward.y).toBeCloseTo(0, 9);
    expect(forward.z).toBeCloseTo(-Math.cos(0.5), 9);

    // `startTurn`: the mouse aims again from the level aim.
    view.blimp = false;
    view.firstPerson = false;
    view.freeLook = false;
    expect(
      rig.routeLook(snapshotOf(1, [levelled], 'active', 1, 0, 2), {
        pitch: 0.3,
        yaw: 0.4
      })
    ).toEqual({ pitch: 0.3, yaw: 0.4 });
  });

  test('the orbit blends its turn at the snapshot fraction', () => {
    const { camera, holders, rig } = build();

    holders.set(1, botHolder());

    const snapshot = snapshotOf(1, [bot], 'releasing', 0.25);

    rig.routeLook(snapshot, { pitch: 0, yaw: 0 });
    // One tick of mouse look turns the orbit by -0.4 (prev 0.5, now 0.1): a quarter of the way is 0.4.
    rig.routeLook(snapshot, { pitch: 0, yaw: 0.4 });
    rig.frame(snapshot);
    expect(rig.readout.mode()).toBe('botOrbit');

    const scene = sceneForward(
      forwardOf(0.5 - 0.1, 0.3 - params.botOrbitRotPitch, [0, 0, 0])
    );
    const looked = camera.getWorldDirection(new PerspectiveCamera().position);

    expect(looked.x).toBeCloseTo(scene[0], 9);
    expect(looked.y).toBeCloseTo(scene[1], 9);
    expect(looked.z).toBeCloseTo(scene[2], 9);
  });

  test('the orbit on the firing bot sits the bot distance behind its eye', () => {
    const { camera, holders, rig } = build();

    holders.set(1, botHolder());

    const snapshot = snapshotOf(1, [bot], 'releasing');

    rig.routeLook(snapshot, { pitch: 0, yaw: 0 });
    rig.frame(snapshot);
    expect(rig.readout.mode()).toBe('botOrbit');

    const scene = sceneForward(
      forwardOf(0.5, 0.3 - params.botOrbitRotPitch, [0, 0, 0])
    );
    const reach = params.botMaxDist - params.botMinDist;

    expect(camera.position.x).toBeCloseTo(10 - scene[0] * reach, 9);
    expect(camera.position.y).toBeCloseTo(3.5 - scene[1] * reach, 9);
    expect(camera.position.z).toBeCloseTo(-20 - scene[2] * reach, 9);
  });

  test('a waiting client zooms the acting bot orbit without taking control of it', () => {
    const { holders, rig, view } = build({ localClient: twoIsLocal });

    holders.set(1, botHolder());
    view.firstPerson = true;
    view.fov = 45;
    const snapshot = snapshotOf(1, [bot], 'starting', 1, 1);
    rig.update(frameOf(0.1));
    expect(rig.routeLook(snapshot, { pitch: 0.1, yaw: 0.2 })).toEqual({
      pitch: 0,
      yaw: 0
    });
    rig.frame(snapshot);

    expect(rig.readout.mode()).toBe('botOrbit');
    expect(rig.applied.horizontal).toBe(81);
  });

  test.each([false, true])(
    'blimp raises the bot camera while retaining the target (waiting = %s)',
    (waiting) => {
      const { camera, holders, rig, view } = build({
        localClient: waiting ? twoIsLocal : undefined
      });
      const snapshot = snapshotOf(1, [bot], 'active', 0.5, 1);
      const look = { pitch: 0, yaw: 0 };

      holders.set(1, botHolder());
      rig.frame(snapshot);
      const before = camera.position.y;

      view.blimp = true;
      rig.routeLook(snapshot, look);
      rig.frame(snapshot);

      const blimp = params.blimpStep / 2;
      const normalPitch = waiting
        ? bot.curr.pitch - params.botOrbitRotPitch
        : bot.curr.pitch;
      const pitch = normalPitch - params.blimpPitch * blimp;
      const chaseOffset = waiting
        ? (params.botMaxDist - params.botMinDist) *
          (Math.sin(normalPitch) - Math.sin(pitch))
        : 0;

      expect(camera.position.y - before).toBeCloseTo(
        params.blimpHeight * blimp + chaseOffset,
        6
      );
      expect(camera.getWorldDirection(new Vector3()).y).toBeCloseTo(
        Math.sin(pitch),
        7
      );
      expect(rig.readout.mode()).toBe(waiting ? 'botOrbit' : 'bot');
    }
  );

  test('a client that holds the turn chases its bot and zooms with first person held', () => {
    const { holders, rig, view } = build({
      localClient: twoIsLocal,
      params: { ...params, zoomSpeedMs: 0 }
    });

    holders.set(1, botHolder());
    view.firstPerson = true;
    view.fov = 45;
    rig.update(frameOf(0.1));
    rig.frame(snapshotOf(1, [bot], 'starting', 1, 2));

    expect(rig.readout.mode()).toBe('bot');
    expect(rig.applied.horizontal).toBe(45);
  });

  test('the shake applies in first person only', () => {
    const { camera, holders, rig, shaken, view } = build();

    holders.set(1, botHolder());

    const snapshot = snapshotOf(1, [bot]);

    rig.routeLook(snapshot, { pitch: 0, yaw: 0 });
    rig.frame(snapshot);
    expect(shaken).toHaveLength(0);
    view.firstPerson = true;
    rig.cut();
    rig.frame(snapshot);
    expect(shaken).toEqual([camera]);
  });

  test('the orbit camera follows a projectile at the orbit distance, and holds the point once it is gone', () => {
    const { camera, holders, rig } = build();
    const projectile = {
      curr: { pitch: 0.4, position: [5, -7, 6], yaw: 1 },
      id: 7,
      kind: 'projectile'
    };
    const holder = new Object3D();

    holder.position.set(5, 6, 7);
    holders.set(7, holder);

    const flying = snapshotOf(7, [projectile], 'flying');

    rig.routeLook(flying, { pitch: 0, yaw: 0 });
    rig.frame(flying);
    expect(rig.readout.mode()).toBe('object');

    const yaw = 1;
    const elevation = 0.4 - params.orbitRotPitch;
    const scene = sceneForward(forwardOf(yaw, elevation, [0, 0, 0]));
    const reach = params.orbitMaxDist - params.orbitMinDist;

    expect(camera.position.x).toBeCloseTo(5 - scene[0] * reach, 9);
    expect(camera.position.y).toBeCloseTo(6 - scene[1] * reach, 9);
    expect(camera.position.z).toBeCloseTo(7 - scene[2] * reach, 9);

    // The projectile is removed: the camera holds its last simulated place (Torque `(5, -7, 6)`), the point mode.
    holders.clear();
    camera.position.set(0, 0, 0);
    rig.frame(snapshotOf(null, [], 'flying'));
    expect(rig.readout.mode()).toBe('point');
    expect(camera.position.x).toBeCloseTo(5 - scene[0] * reach, 9);
    expect(camera.position.y).toBeCloseTo(6 - scene[1] * reach, 9);
  });

  // spec: docs/specs/game/scenes/match.md#the-driver
  test('a lethal impact cuts from the projectile to the dying bot before the next chase', () => {
    const { camera, holders, rig } = build();
    const victim = { ...bot, id: 2, life: 'dead' };
    const projectile = { curr: bot.curr, id: 7, kind: 'projectile' };
    const item = { curr: bot.curr, id: 9, kind: 'item' };
    const victimHolder = botHolder();

    victimHolder.position.set(-12, 5, 13);
    holders.set(1, botHolder());
    holders.set(2, victimHolder);
    holders.set(7, new Object3D());
    holders.set(9, new Object3D());

    rig.frame(snapshotOf(7, [bot, victim, projectile], 'flying'));
    expect(rig.readout.mode()).toBe('object');

    // The sim can still name the exploded projectile, but its entity is gone.
    rig.frame(snapshotOf(7, [bot, victim], 'flying', 0));
    expect(rig.readout.mode()).toBe('death');

    const eye = new Vector3(-12, 6.5, 13);
    const focus = camera.position
      .clone()
      .addScaledVector(
        camera.getWorldDirection(new Vector3()),
        params.botMaxDist - params.botMinDist
      );

    expect(focus.distanceTo(eye)).toBeCloseTo(0, 9);
    rig.frame(snapshotOf(9, [bot, victim, item], 'ending'));
    expect(rig.readout.mode()).toBe('death');

    const deathPosition = camera.position.clone();
    const destroyed = { ...victim, life: 'destroyed' };

    rig.frame(snapshotOf(1, [bot, destroyed], 'ending'));
    expect(camera.position.distanceTo(deathPosition)).toBeCloseTo(0, 9);
    rig.frame(snapshotOf(9, [bot, destroyed, item], 'ending'));
    expect(rig.readout.mode()).toBe('item');
    rig.frame(snapshotOf(1, [bot, victim], 'starting', 0, null, 2));
    expect(rig.readout.mode()).toBe('bot');
  });

  test('the orbit on the item endTurn spawned sits the item distance from its centre', () => {
    const { camera, holders, rig } = build();
    const item = {
      curr: { pitch: 0.4, position: [5, -7, 6], yaw: 1 },
      id: 9,
      kind: 'item'
    };
    const holder = new Object3D();

    holder.position.set(5, 6, 7);
    holders.set(9, holder);

    const ending = snapshotOf(9, [item], 'ending');

    rig.routeLook(ending, { pitch: 0, yaw: 0 });
    rig.frame(ending);
    expect(rig.readout.mode()).toBe('item');

    // itemMaxDist 8 - itemMinDist 0.2 = 7.8, against 16 for a projectile and 4.8 for a bot.
    expect(camera.position.distanceTo(holder.position)).toBeCloseTo(7.8, 9);
  });

  // spec: docs/specs/networking/classic-directory.md#live-spectators
  test('the free camera overrides the match pose, the director keeps advancing, and the care package still shows (spectator)', () => {
    const { camera, holders, rig } = build();
    const placed: RenderSnapshot[] = [];
    const item = {
      curr: { pitch: 0.4, position: [5, -7, 6], yaw: 1 },
      id: 9,
      kind: 'item'
    };
    const itemHolder = new Object3D();

    itemHolder.position.set(5, 6, 7);
    holders.set(1, botHolder());
    holders.set(9, itemHolder);
    rig.setFreeCamera((snapshot) => {
      placed.push(snapshot);
      camera.position.set(999, 999, 999);
    });

    // A spectator has no local client: it sees the own-turn chase camera, and the free camera overrides it.
    const turn = snapshotOf(1, [bot], 'starting', 1, 1);

    rig.routeLook(turn, { pitch: 0, yaw: 0 });
    rig.frame(turn);
    expect(rig.readout.mode()).toBe('bot');
    expect(placed).toEqual([turn]);
    expect(camera.position.toArray()).toEqual([999, 999, 999]);

    // The director advanced to the care package while the free camera was on, and the match camera shows it.
    const ending = snapshotOf(9, [item], 'ending', 1, 1);

    rig.routeLook(ending, { pitch: 0, yaw: 0 });
    rig.frame(ending);
    expect(rig.readout.mode()).toBe('item');
    expect(placed).toHaveLength(1);
    expect(camera.position.distanceTo(itemHolder.position)).toBeCloseTo(7.8, 9);

    // The item focus ends: the free camera places the pose again.
    rig.frame(snapshotOf(1, [bot], 'starting', 1, 1, 2));
    expect(rig.readout.mode()).toBe('bot');
    expect(placed).toHaveLength(2);
  });

  test('leaving the free camera gives the match camera back with a cut', () => {
    const { rig, view } = build();
    const snapshot = snapshotOf(1, [bot], 'active', 0.5);

    rig.routeLook(snapshot, { pitch: 0, yaw: 0 });
    view.freeLook = true;
    rig.routeLook(snapshot, { pitch: 0.2, yaw: 0.4 });
    rig.setFreeCamera(() => 0);
    expect(rig.state.headYaw(0.5)).not.toBe(rig.state.headYaw(1));
    rig.setFreeCamera(null);
    expect(rig.state.headYaw(0.5)).toBe(rig.state.headYaw(1));
  });

  test('without a dev camera or focus the camera is left alone when nothing is followed', () => {
    const { camera, rig } = build();

    camera.position.set(1, 2, 3);
    rig.frame(snapshotOf(null, []));
    expect(camera.position.toArray()).toEqual([1, 2, 3]);
    expect(rig.devCameraFrozen()).toBe(false);
  });

  test('the dev camera freezes the pose its parameter gives, and releasing it restores the match FOV', () => {
    const { asked, camera, holders, rig } = build();
    let changes = 0;

    holders.set(1, botHolder());
    rig.onCameraChange(() => {
      changes += 1;
    });

    expect(rig.setDevCamera('1,2,3;1,12,3;70v')).toBeNull();
    expect(rig.devCameraFrozen()).toBe(true);
    rig.frame(snapshotOf(1, [bot]));
    rig.frame(snapshotOf(null, []));
    // Torque `(1, 2, 3)` is scene `(1, 3, -2)`.
    expect(camera.position.toArray()).toEqual([1, 3, -2]);
    expect(camera.fov).toBe(70);
    expect(asked).toEqual([]);
    expect(changes).toBe(1);

    rig.setDevCamera(null);
    expect(rig.devCameraFrozen()).toBe(false);
    expect(camera.fov).toBe(verticalFov(90, camera.aspect));
    expect(changes).toBe(2);
  });

  test('a production build hands no parser: a dev camera is refused and nothing freezes', () => {
    const { camera, rig } = build({ noParser: true });

    expect(rig.setDevCamera('1,2,3;1,12,3;70v')).toBeInstanceOf(Error);
    expect(rig.devCameraFrozen()).toBe(false);
    expect(camera.fov).toBe(60);
  });

  test('a bad dev camera text is refused and changes nothing', () => {
    const { camera, rig } = build();

    expect(rig.setDevCamera('nonsense')).toBeInstanceOf(Error);
    expect(rig.devCameraFrozen()).toBe(false);
    expect(camera.fov).toBe(60);
  });

  test('a bad dev camera text leaves a frozen camera frozen', () => {
    const { camera, rig } = build();

    expect(rig.setDevCamera('1,2,3;1,12,3;70v')).toBeNull();
    expect(rig.setDevCamera('nonsense')).toBeInstanceOf(Error);
    expect(rig.devCameraFrozen()).toBe(true);
    rig.frame(snapshotOf(null, []));
    expect(camera.position.toArray()).toEqual([1, 3, -2]);
  });

  test('the focus keeps its fixed offset from the entity, until cleared', () => {
    const { camera, holders, rig } = build();
    const holder = botHolder();

    holders.set(1, holder);
    rig.setFocus(1);
    rig.frame(snapshotOf(null, []));
    expect(camera.position.toArray()).toEqual([
      holder.position.x + CAMERA_OFFSET.x,
      holder.position.y + CAMERA_OFFSET.y,
      holder.position.z + CAMERA_OFFSET.z
    ]);

    // The camera looks at one metre above the entity's feet (`LOOK_HEIGHT`), from the fixed offset.
    const aim = new Vector3(0, 1, 0).sub(CAMERA_OFFSET).normalize();
    const looked = camera.getWorldDirection(new Vector3());

    expect(looked.x).toBeCloseTo(aim.x, 9);
    expect(looked.y).toBeCloseTo(aim.y, 9);
    expect(looked.z).toBeCloseTo(aim.z, 9);

    rig.setFocus(null);
    camera.position.set(0, 0, 0);
    rig.frame(snapshotOf(null, []));
    expect(camera.position.toArray()).toEqual([0, 0, 0]);
  });

  test('dispose removes the viewport subscription and the listeners; a second call does nothing', () => {
    const { camera, rig, size, unsubscribed, viewportListeners } = build();
    let changes = 0;

    rig.onCameraChange(() => {
      changes += 1;
    });
    expect(viewportListeners.size).toBe(1);
    rig.dispose();
    rig.dispose();
    expect(unsubscribed()).toBe(1);
    expect(viewportListeners.size).toBe(0);

    size.deviceWidth = 100;
    rig.fit();
    expect(camera.aspect).not.toBe(1);
    expect(changes).toBe(0);
  });
});
