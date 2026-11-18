// T-151: the camera's formulas against the rules cited in `camera-rig.ts` (`docs/research/camera.md`).
import { describe, expect, test } from 'bun:test';

import {
  type CameraParams,
  type CameraPose,
  createCameraDirector,
  createCameraRig,
  createModeReadout,
  LOOK_LIMIT,
  MAX_FREELOOK,
  orbitPose,
  type RayCast,
  SAMPLE_EYE_ELEVATION,
  SAMPLE_HEAD_YAW,
  SAMPLE_ORBIT_ELEVATION,
  SAMPLE_ORBIT_YAW,
  SAMPLE_POS,
  thirdPersonPose,
  type Vec3
} from './camera-rig.ts';

const params: CameraParams = {
  botMaxDist: 5,
  botMinDist: 0.2,
  botOrbitRotPitch: 0.1,
  cameraRadius: 0.05,
  cameraSpeed: 10,
  collisionAdjust: 0.1,
  headDecay: 0.5,
  itemMaxDist: 8,
  itemMinDist: 0.2,
  itemRotPitch: 0.5,
  orbitFollowIdleTicks: 156,
  orbitFollowLerp: 0.2,
  orbitMaxDist: 18,
  orbitMinDist: 2,
  orbitRotPitch: 0.2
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

  test('the third-person fraction moves at cameraSpeed per second and stops at 0 and 1', () => {
    const rig = createCameraRig(params);

    expect(rig.advance(1, false)).toBe(1);
    expect(rig.advance(0.05, true)).toBeCloseTo(0.5);
    expect(rig.advance(1, true)).toBe(0);
    expect(rig.advance(0.02, false)).toBeCloseTo(0.2);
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
    rig.advance(0.2, false);

    rig.sampleInput.alpha = 0.4;

    const cells = rig.sample();

    expect(cells[SAMPLE_EYE_ELEVATION]).toBe(rig.eyeElevation(0.4));
    expect(cells[SAMPLE_HEAD_YAW]).toBe(rig.headYaw(0.4));
    expect(cells[SAMPLE_ORBIT_ELEVATION]).toBe(rig.orbitElevation(0.4));
    expect(cells[SAMPLE_ORBIT_YAW]).toBe(rig.orbitYaw(0.4));
    expect(cells[SAMPLE_POS]).toBe(rig.pos());
  });
});
