// The match camera's rules (T-151), as pure functions over numbers in Torque coordinates (`docs/research/camera.md`
// has the evidence for every value). Presentation only: nothing here is read by the simulation, and the sim sees the
// camera only through the pull-in ray (`botzin_sim_cast_ray`).
//
// Conventions of the port, not the original's: a heading is counter-clockwise from above and an elevation is positive
// up, as the simulation stores them (`flight.rs` `aim_vector`: forward `(-sin yaw cos pitch, cos yaw cos pitch, sin pitch)`).
// The original's `Move` carries the opposite signs (positive yaw is a right turn, positive pitch looks down:
// stock `m_matF_set_euler`, `mMath_C.cc:203-262`, same code at `bin:0x5a6520`). Since T-152 the simulation takes the
// `Move` in those signs (`player_physics.rs` `look`), so `route` hands it the mouse deltas as they are.

import type { EntityView, RenderSnapshot } from '@botzin/snapshot/types';
import type { Object3D, PerspectiveCamera } from 'three/webgpu';

import { Vector3 } from 'three/webgpu';

import type { EngineViewport } from '../../engine/viewport.ts';

import { FRAME_DELTA_S, type FrameInfo } from '../../engine/loop.ts';
import { hypot3 } from '../../render-kit/effects/hypot.ts';
import { lookCameraAt } from '../../renderer/camera-look.ts';
import { cameraTaste } from '../../renderer/camera-taste.ts';
import {
  applyDevCamera,
  applyMatchFov,
  type DevCamera,
  verticalFov
} from '../../renderer/dev-camera.ts';
import { createControlEye } from './control-eye.ts';
import { quantiseAngle } from './controls.ts';
import { PROJECTILE_CAMERA } from './data/weapon-presentation.ts';

/** The camera values (the lever group `camera`, `renderer/camera-params.ts`). */
export type CameraParams = {
  readonly blimpHeight: number;
  readonly blimpPitch: number;
  readonly blimpStep: number;
  readonly botMaxDist: number;
  readonly botMinDist: number;
  readonly botOrbitRotPitch: number;
  readonly cameraRadius: number;
  readonly collisionAdjust: number;
  readonly headDecay: number;
  readonly immediateLook: boolean;
  readonly itemMaxDist: number;
  readonly itemMinDist: number;
  readonly itemRotPitch: number;
  readonly orbitFollowIdleTicks: number;
  readonly orbitFollowLerp: number;
  readonly orbitMaxDist: number;
  readonly orbitMinDist: number;
  readonly orbitRotPitch: number;
  readonly zoomSpeedMs: number;
};

/**
 * The pull-in ray: one call writes the fraction of `from -> to` at the first surface into `out[0]` (`-1` for none) and the
 * hit surface's unit normal into `out[1..3]`. Cells in and out, so no double crosses a call (T-340).
 */
export type RayCast = {
  readonly into: (from: Vec3, to: Vec3, out: Float64Array) => void;
};

/** The ray's result cells: `t`, then the normal. One camera pose runs at a time. */
const rayCells = new Float64Array(4);

/** Three numbers. */
export type Vec3 = [number, number, number];

/** `maxFreelookAngle` (`script:base/server/player.cs:596 "maxFreelookAngle"`). */
export const MAX_FREELOOK = 3;
/** `minLookAngle` and `maxLookAngle` (`script:base/server/player.cs:594,595`). */
export const LOOK_LIMIT = 1.4;
/** `MaxPitch` of the orbit camera (`bin:0x721fa8` 1.3962, `Camera::processTick` clamps `mRot.x`, `bin:0x47ab39`). */
export const ORBIT_MAX_PITCH = 1.3962;
/** The orbit pull-in ray is `2.5` times the distance (HYPOTHESIS: stock `Camera::validateEyePoint`). */
const ORBIT_RAY_SCALE = 2.5;
/** ShapeBaseData's horizontal FOV bounds, shared by the bot and Observer (`bin:0x4c9249..0x4c9268`). */
const MIN_CAMERA_FOV = 5;
const MAX_CAMERA_FOV = 120;

/** Clamps `value` to `-limit..limit`. */
const clamp = (value: number, limit: number) =>
  Math.min(limit, Math.max(-limit, value));

/** Writes the unit forward vector of a heading and an elevation. */
export const forwardOf = (yaw: number, elevation: number, out: Vec3) => {
  const flat = Math.cos(elevation);

  out[0] = -Math.sin(yaw) * flat;
  out[1] = Math.cos(yaw) * flat;
  out[2] = Math.sin(elevation);

  return out;
};

/** The camera's place and aim: `position` and the unit `forward`, Torque coordinates. */
export type CameraPose = { forward: Vec3; position: Vec3 };

/**
 * `ShapeBase::getCameraTransform` for a bot (`bin:0x4bcc30`). With `pos` 0 the camera is the eye. Otherwise it sits
 * `(max - min) * pos` behind the eye along the eye's forward vector (the datablock has no camera node, so the start
 * is the eye position, `bin:0x4bcfb5`), and a ray from the eye to that point pulls it in: with a hit at `t`,
 * `adj = (-dot(vec, normal) / |vec|) * 0.1` and `newPos = max(0, t - adj)`; `newPos` 0 puts the camera on the eye,
 * else it sits at `eye + vec * newPos` (`bin:0x4bd08c..0x4bd1ed`).
 */
export const thirdPersonPose = (
  params: CameraParams,
  cast: RayCast,
  scratch: { end: Vec3; vec: Vec3 },
  input: {
    blimp?: number;
    elevation: number;
    eye: Vec3;
    pos: number;
    yaw: number;
  },
  out: CameraPose
) => {
  const { end, vec } = scratch;
  const { eye } = input;

  // `forwardOf` written inline: its yaw and elevation would be double arguments per call (T-331).
  const flat = Math.cos(input.elevation);

  out.forward[0] = -Math.sin(input.yaw) * flat;
  out.forward[1] = Math.cos(input.yaw) * flat;
  out.forward[2] = Math.sin(input.elevation);

  const distance = (params.botMaxDist - params.botMinDist) * input.pos;
  // ShapeBase's camera transform (`bin:0x4c9fb0`) tilts the output, while the pull-back direction stays on the eye axis.
  const blimp = input.pos === 0 ? 0 : (input.blimp ?? 0);
  const height = blimp * params.blimpHeight;

  vec[0] = -out.forward[0] * distance;
  vec[1] = -out.forward[1] * distance;
  vec[2] = -out.forward[2] * distance;
  end[0] = eye[0] + vec[0];
  end[1] = eye[1] + vec[1];
  end[2] = eye[2] + height + vec[2];
  out.position[0] = end[0];
  out.position[1] = end[1];
  out.position[2] = end[2];

  if (input.pos === 0) {
    out.position[0] = eye[0];
    out.position[1] = eye[1];
    out.position[2] = eye[2];

    return out;
  }

  if (blimp !== 0) {
    forwardOf(
      input.yaw,
      input.elevation - blimp * params.blimpPitch,
      out.forward
    );
  }

  // The chase ray starts at the raised pivot too (`bin:0x4ca1de..0x4ca289`). Reuse the output position as scratch.
  out.position[0] = eye[0];
  out.position[1] = eye[1];
  out.position[2] = eye[2] + height;
  cast.into(out.position, end, rayCells);

  const t = rayCells[0] ?? -1;

  if (t < 0) {
    out.position[0] = end[0];
    out.position[1] = end[1];
    out.position[2] = end[2];
    return out;
  }

  // `hypot3` is `Math.hypot` without the varargs call (`render-kit/effects/hypot.ts`, same algorithm, tested equal).
  const length = hypot3(vec[0], vec[1], vec[2]);
  const dot =
    vec[0] * (rayCells[1] ?? 0) +
    vec[1] * (rayCells[2] ?? 0) +
    vec[2] * (rayCells[3] ?? 0);
  const adjust = length === 0 ? 0 : (-dot / length) * params.collisionAdjust;
  const fraction = Math.max(0, t - adjust);

  // Unrolled: an indexed read with `?? 0` is a tagged value, which boxes the double (T-331).
  out.position[0] = fraction === 0 ? eye[0] : eye[0] + vec[0] * fraction;
  out.position[1] = fraction === 0 ? eye[1] : eye[1] + vec[1] * fraction;
  out.position[2] =
    fraction === 0 ? eye[2] : eye[2] + height + vec[2] * fraction;

  return out;
};

/**
 * `Camera::validateEyePoint(1.0)` for the orbit camera (stock `camera.cc:563-600`, `HYPOTHESIS` that the binary keeps it:
 * `Camera::setOrbitMode` at `bin:0x47b2a0` takes `(object, position, rotation, min, max)` like the 1.2 engine): the camera
 * sits `distance` (`max - min` of the orbited object's datablock) behind `center` along its forward vector; a ray of `2.5` times that finds a wall, and a hit whose
 * normal faces the camera (`dot > 0.01`) stops the camera at `dot(center - hit, dir) - radius / dot`, clamped to
 * `0..distance`.
 */
export const orbitPose = (
  params: CameraParams,
  cast: RayCast,
  scratch: { far: Vec3 },
  input: { center: Vec3; distance: number; elevation: number; yaw: number },
  out: CameraPose
) => {
  const { far } = scratch;
  const { center, distance } = input;
  // `forwardOf` written inline (double arguments per call otherwise, T-331).
  const dir = out.forward;
  const flat = Math.cos(input.elevation);

  dir[0] = -Math.sin(input.yaw) * flat;
  dir[1] = Math.cos(input.yaw) * flat;
  dir[2] = Math.sin(input.elevation);

  far[0] = center[0] - dir[0] * ORBIT_RAY_SCALE * distance;
  far[1] = center[1] - dir[1] * ORBIT_RAY_SCALE * distance;
  far[2] = center[2] - dir[2] * ORBIT_RAY_SCALE * distance;
  let reach = distance;
  rayCells[0] = -1;

  if (distance !== 0) {
    cast.into(center, far, rayCells);
  }

  const t = rayCells[0];

  if (t >= 0) {
    const dot =
      dir[0] * (rayCells[1] ?? 0) +
      dir[1] * (rayCells[2] ?? 0) +
      dir[2] * (rayCells[3] ?? 0);

    if (dot > 0.01) {
      // `dot(center - point, dir)` with `point = center + (far - center) * t` and `far - center = -dir * 2.5 d`.
      const along = t * ORBIT_RAY_SCALE * distance;

      reach = Math.min(
        distance,
        Math.max(0, along - (1 / dot) * params.cameraRadius)
      );
    }
  }

  out.position[0] = center[0] - dir[0] * reach;
  out.position[1] = center[1] - dir[1] * reach;
  out.position[2] = center[2] - dir[2] * reach;

  return out;
};

/** What the match camera frames. */
export type CameraMode =
  /** The own-turn chase camera on a bot (`ShapeBase::getCameraTransform`). */
  | 'bot'
  /**
   * `setOrbitMode(Player, eye, 0.2, 5)` on the firing bot from `onStartFire` to the hand-over (`processStageEnd` ->
   * `focusOnObject(%client.Player)`, `game.cs:346-351`, `:850-856`), held through `endTurn` (the camera is the control object).
   */
  | 'botOrbit'
  /** The end-of-turn orbit on a dying bot. */
  | 'death'
  /** `setOrbitMode(item, ...)` on the item `endTurn` spawned (`respawnItems` -> `focusAllClients`, `game.cs:1572`), until `nextTurn`. */
  | 'item'
  /** `setOrbitMode(object, ...)` on the flying projectile (`weapon.cs:172` hand-over). */
  | 'object'
  /** `setOrbitMode(0, transform, ...)` at the point the projectile was removed (`weapon.cs:224`). */
  | 'point';

/** What the rig reads of a snapshot each tick. */
export type RigTarget = {
  /**
   * Orbit mode 2 (the camera orbits a live object): the heading follows the object while the mouse is idle. False in the
   * point mode 3, where the rotation only takes the mouse (`Camera::processTick`, `bin:0x47abf4`).
   */
  readonly follow?: boolean;
  /** The followed entity's id, or `null`. */
  readonly id: null | number;
  /** `bot` runs the own-turn chase camera; anything else (a projectile) runs the orbit camera. */
  readonly kind: 'bot' | 'other';
  /** A bot's aim elevation (`Pose.pitch`), radians. */
  readonly pitch: number;
  /** The firing client sends its Move to the followed projectile (game.cs:1051). */
  readonly projectileControl?: boolean;
  /** The ready stage (phase `starting`): a new chase attachment starts with no blimp lift. */
  readonly ready?: boolean;
  /** Where an orbit starts and, in mode 2, where it points while following; level and facing +Y when absent. */
  readonly start?: { readonly elevation: number; readonly yaw: number };
  /** The current turn, so a bot can receive a fresh chase attachment on consecutive turns. */
  readonly turn?: number;
};

/** Turn phases in which the camera still holds the impact point: from the shot to `nextTurn` (`game.cs:195`). */
const HOLD_PHASES: ReadonlySet<string> = new Set(['ending', 'flying']);
/** Whether a death can take over the camera at the close of a turn or match. */
const deathFocusPhase = (phase: string) =>
  HOLD_PHASES.has(phase) || phase === 'over' || phase === 'releasing';

/** Phases from `onStartFire` to `nextTurn` (`Releasing` is `onStartFire`, `game.cs:364`). */
const SHOT_PHASES: ReadonlySet<string> = new Set([
  'ending',
  'flying',
  'releasing'
]);

/**
 * The camera's mode over a shot, from the sim's own state only (so both peers agree): the followed projectile is
 * `object`; once it is removed (`ProjectileData::onRemove`, `weapon.cs:224`) the camera stays `point` at its last
 * place while the turn is `flying` or `ending` (`processStageEnd` does not refocus the bot while the camera is the
 * control object, `game.cs:348`); `nextTurn` (phase `starting`, `controlPlayer` -> `controlObject`, `game.cs:1040`)
 * returns it to the bot.
 */
export const createCameraDirector = () => {
  let mode: CameraMode = 'bot';
  let heldId = -1;
  const center: Vec3 = [0, 0, 0];
  const lastSim: Vec3 = [0, 0, 0];

  return {
    /** The held projectile's last place (Torque coordinates). */
    center,
    /** The held projectile's id, `-1` for none. */
    heldId: () => heldId,
    /**
     * Records the followed projectile's simulated place of this snapshot (Torque coordinates). The held point is the
     * last one: the original's `mPosition` equals the projectile's final position (`work/t-169/run-b` H0: the camera's
     * `mPosition` (7.466, -154.401, 72.794) is the projectile's last `getPosition`), while the drawn mesh lags it.
     */
    markSim: (x: number, y: number, z: number) => {
      lastSim[0] = x;
      lastSim[1] = y;
      lastSim[2] = z;
    },
    /** Records the followed projectile's place this frame (Torque coordinates). */
    remember: (x: number, y: number, z: number) => {
      center[0] = x;
      center[1] = y;
      center[2] = z;
    },
    /**
     * The mode for what the snapshot follows (`projectileId` is `-1` when it follows a bot; `itemId` is the item
     * `endTurn` spawned, `-1` for none). `waiting` is a local client that does not hold the turn: before the shot it
     * orbits the acting bot instead of chasing it. A dying bot takes over after the projectile disappears.
     */
    update: (
      projectileId: number,
      phase: string,
      itemId = -1,
      waiting = false,
      deathId = -1
    ): CameraMode => {
      if (projectileId >= 0) {
        mode = 'object';
        heldId = projectileId;
      } else if (deathId >= 0) {
        mode = 'death';
        heldId = deathId;
      } else if (itemId >= 0 && phase === 'ending') {
        mode = 'item';
        heldId = itemId;
      } else if (mode === 'death' && deathFocusPhase(phase)) {
        // Keep the death orbit at its last centre until item focus or the next turn.
      } else if (mode === 'item' && phase === 'ending') {
        // The item is gone (picked up): the camera keeps its orbit until `nextTurn`; `heldId` stays.
      } else if (
        (mode === 'object' || mode === 'point') &&
        HOLD_PHASES.has(phase)
      ) {
        if (mode === 'object') {
          center[0] = lastSim[0];
          center[1] = lastSim[1];
          center[2] = lastSim[2];
        }

        mode = 'point';
      } else if (
        (mode === 'bot' || mode === 'botOrbit') &&
        SHOT_PHASES.has(phase)
      ) {
        mode = 'botOrbit';
        heldId = -1;
      } else {
        mode = 'bot';
        heldId = -1;
      }

      // A client that does not hold the turn never gets the chase camera: its control object is the camera, which
      // `controlObject` puts in orbit mode 2 on the acting bot at `nextTurn` (`game.cs:1040-1062`, `focusOnObject`
      // `game.cs:850-856`; `docs/research/waiting-player.md` section 1, T-178).
      if ((waiting || phase === 'pending') && mode === 'bot') {
        mode = 'botOrbit';
      }

      return mode;
    }
  };
};

/**
 * The director's mode together with the turn phase and turn client of the snapshot it was computed from (T-188). The
 * readout of one is never paired with another snapshot's turn: `latest` can move between draws (a peer's message), the
 * mode only moves when the rig reads a snapshot.
 */
export const createModeReadout = () => {
  let mode: CameraMode = 'bot';
  let phase: null | string = null;
  let turnClient: null | number = null;

  return {
    /** The mode of the last recorded snapshot. */
    mode: () => mode,
    /** The turn phase of the last recorded snapshot. */
    phase: () => phase,
    /** Records the mode computed from a snapshot with that snapshot's turn phase and client. */
    record: (
      next: CameraMode,
      nextPhase: null | string,
      nextTurnClient: null | number
    ) => {
      mode = next;
      phase = nextPhase;
      turnClient = nextTurnClient;
    },
    /** The turn client of the last recorded snapshot. */
    turnClient: () => turnClient
  };
};

/** The look a camera mode that keeps the bot still gives the simulation. */
const NO_LOOK = { pitch: 0, yaw: 0 } as const;

/**
 * The ready stage: `nextTurn` to `startTurn` (phase `starting`, `TurnStartDelay`, `game.cs:199-234`), while "Get Ready"
 * shows and the turn client's bots are locked (`lockPlayers("1")`, `game.cs:227`).
 */
const readyStage = (snapshot: RenderSnapshot) =>
  snapshot.hud.phase === 'starting';

/** The cells of `rig.sample()`: head and orbit angles, bot distance and blimp fraction. */
export const SAMPLE_EYE_ELEVATION = 0;
export const SAMPLE_HEAD_YAW = 1;
export const SAMPLE_ORBIT_ELEVATION = 2;
export const SAMPLE_ORBIT_YAW = 3;
export const SAMPLE_POS = 4;
export const SAMPLE_BLIMP = 5;
const SAMPLE_CELLS = 6;

/** Creates the camera state: the head, the orbit angles and the third-person fraction. */
export const createCameraRig = (params: CameraParams) => {
  // The head, in the port's signs: `headYaw` counter-clockwise from the body, `elevation` up (`Player+0x83c`, `+0x840`).
  const head = { elevation: 0, prevElevation: 0, prevYaw: 0, yaw: 0 };
  // Pitch relative to body aim contributed by free look. Releasing free look still recentres the head per tick.
  const freePitch = { current: 0, previous: 0 };
  const orbit = { elevation: 0, yaw: 0 };
  // The orbit angles of the tick before, so a frame between two ticks draws a smooth turn (T-182). Kept apart from
  // `orbit`, which stays the plain state the debug seam copies.
  const orbitPrev = { elevation: 0, yaw: 0 };
  // `Camera+0x7b4`: ticks since the mouse last moved the orbit, `0x9c` at `setOrbitMode` (`bin:0x47b3e3`).
  let idle = 0;
  let controlled: null | number = null;
  let controlledTurn: number | undefined;
  let orbiting: null | number = null;
  // The third-person fraction lives in a field: a captured `let` double is a new heap number per write, and a typed-array read needs `?? 0`, which boxes it (T-331, T-340).
  const pos = { value: 1 };
  const botBlimp = new Map<number, { current: number; previous: number }>();
  const noBotBlimp = { current: 0, previous: 0 };
  const orbitBlimp = { current: 0, previous: 0 };
  let blimp = noBotBlimp;
  /** The cells {@link sample} writes, one array per rig. */
  const sampleCells = new Float64Array(SAMPLE_CELLS);
  /** The tick fraction {@link sample} reads, written by the caller: a plain number field (no argument, which would be boxed, and no typed-array read, whose `?? 0` boxes in Maglev; T-340, T-400). */
  const sampleInput = { alpha: 0 };

  /** Attaches on a cut, including the first draw if it sees the new target before the next input tick. */
  const attach = (target: RigTarget) => {
    if (target.kind === 'other') {
      controlled = null;
      blimp = orbitBlimp;

      if (orbiting !== target.id) {
        orbiting = target.id;
        // `setOrbitMode` ends with the follow at factor 1.0 (`bin:0x47b30d`): the camera starts at the object's rotation
        // plus `cameraRotOffset` (`docs/research/camera.md` "After the impact").
        orbit.yaw = target.start?.yaw ?? 0;
        orbit.elevation = target.start?.elevation ?? 0;
        idle = params.orbitFollowIdleTicks;
        // A cut: the new orbit does not blend from the old angles.
        orbitPrev.yaw = orbit.yaw;
        orbitPrev.elevation = orbit.elevation;
        blimp.previous = blimp.current;
      }

      return;
    }

    orbiting = null;

    if (
      controlled !== target.id ||
      controlledTurn !== target.turn ||
      blimp === orbitBlimp
    ) {
      controlled = target.id;
      controlledTurn = target.turn;
      head.yaw = 0;
      head.elevation = target.pitch;
      head.prevYaw = 0;
      head.prevElevation = target.pitch;
      freePitch.current = 0;
      freePitch.previous = 0;

      // ShapeBase owns the blimp fraction. A change of robot cuts to that robot's last view.
      const id = target.id;

      if (id === null) {
        blimp = noBotBlimp;
      } else {
        const saved = botBlimp.get(id);

        blimp = saved ?? { current: 0, previous: 0 };
        if (saved === undefined) {
          botBlimp.set(id, blimp);
        }
      }
      // spec: docs/specs/game/engine/camera-rigs.md#the-ready-stage
      if (target.ready === true) {
        blimp.current = 0;
      }
      blimp.previous = blimp.current;
    }
  };

  /**
   * Applies one tick of mouse look and returns what the simulation gets (`yaw`, `pitch` in the original's `Move` signs: right and down are positive).
   *
   * Free look (`Player::updateMove`, `bin:0x4ac764`: the move's `freeLook` byte alone picks the branch for an unmounted
   * bot): the heading and the aim stay, the head turns by the deltas, `Player+0x83c` clamped to `+-maxFreelookAngle`
   * and `Player+0x840` to the look limits (`bin:0x4ac834`). Otherwise the head comes back by `decay` per tick
   * (`Player+0x83c *= 0.5`; `Player+0x840` moves half way to the aim, `bin:0x4ac7ad..`). Orbit camera: the deltas turn
   * the camera and the bot gets none (the camera is the control object).
   */
  const route = (
    target: RigTarget,
    look: { readonly pitch: number; readonly yaw: number },
    freeLook: boolean,
    firstPerson = false,
    blimpHeld = false
  ) => {
    attach(target);
    // ShapeBase::processTick (`bin:0x4cd8ea..0x4cd9a9`): E sets mCameraPos in one move, Q ramps a separate fraction.
    pos.value = firstPerson ? 0 : 1;
    blimp.previous = blimp.current;
    const step = blimpHeld ? params.blimpStep : -params.blimpStep;

    blimp.current = Math.min(1, Math.max(0, Math.fround(blimp.current + step)));

    if (target.kind === 'other') {
      orbitPrev.yaw = orbit.yaw;
      orbitPrev.elevation = orbit.elevation;

      if (target.projectileControl && target.start !== undefined) {
        orbit.yaw = target.start.yaw;
        orbit.elevation = target.start.elevation;
        return look;
      }

      // `Camera::processTick` (`bin:0x47aac0`): the deltas add to `mRot` (pitch clamped to +-1.3962, `bin:0x47ab39`);
      // a delta resets the idle counter (`bin:0x47ab9d`), an idle tick in mode 2 counts it (`bin:0x47ab92`).
      orbit.yaw -= look.yaw;
      orbit.elevation = clamp(orbit.elevation - look.pitch, ORBIT_MAX_PITCH);

      if (look.yaw !== 0 || look.pitch !== 0) {
        idle = 0;
      } else if (target.follow === true) {
        idle += 1;
      }

      // The follow runs once the counter exceeds the limit (`bin:0x47abf4`, `ja`): `mRot` moves a fraction of the way to
      // the object's rotation each tick (`bin:0x5a4790`, factor `0x721f8c` = 0.2).
      if (
        target.follow === true &&
        target.start !== undefined &&
        idle > params.orbitFollowIdleTicks
      ) {
        orbit.yaw += (target.start.yaw - orbit.yaw) * params.orbitFollowLerp;
        orbit.elevation +=
          (target.start.elevation - orbit.elevation) * params.orbitFollowLerp;
      }

      return NO_LOOK;
    }

    head.prevYaw = head.yaw;
    head.prevElevation = head.elevation;

    freePitch.previous = freePitch.current;
    if (freeLook) {
      head.yaw = clamp(head.yaw - look.yaw, MAX_FREELOOK);
      head.elevation = clamp(head.elevation - look.pitch, LOOK_LIMIT);
      freePitch.current = head.elevation - target.pitch;

      return NO_LOOK;
    }

    freePitch.current *= 1 - params.headDecay;
    head.yaw *= params.headDecay;
    const aim = clamp(target.pitch - look.pitch, LOOK_LIMIT);

    head.elevation += (aim - head.elevation) * params.headDecay;

    return look;
  };

  /**
   * A cut (a new target, a respawn, a mode change): what the next draw shows is the state itself, with no blend from the
   * poses of the tick before and no ramp from the old third-person fraction (INV-PLATFORM-007).
   */
  const snap = (firstPerson: boolean) => {
    head.prevYaw = head.yaw;
    head.prevElevation = head.elevation;
    orbitPrev.yaw = orbit.yaw;
    orbitPrev.elevation = orbit.elevation;
    blimp.previous = blimp.current;
    pos.value = firstPerson ? 0 : 1;
  };

  /**
   * The tick-fraction readouts in one call, written into the rig's cells: the getters below return doubles,
   * which are heap numbers when the call is not inlined into the draw loop (T-331). Same formulas, same values.
   */
  const sample = () => {
    const { alpha } = sampleInput;

    sampleCells[SAMPLE_EYE_ELEVATION] =
      head.prevElevation + (head.elevation - head.prevElevation) * alpha;
    sampleCells[SAMPLE_HEAD_YAW] =
      head.prevYaw + (head.yaw - head.prevYaw) * alpha;
    sampleCells[SAMPLE_ORBIT_ELEVATION] =
      orbitPrev.elevation + (orbit.elevation - orbitPrev.elevation) * alpha;
    sampleCells[SAMPLE_ORBIT_YAW] =
      orbitPrev.yaw + (orbit.yaw - orbitPrev.yaw) * alpha;
    sampleCells[SAMPLE_POS] = pos.value;
    sampleCells[SAMPLE_BLIMP] =
      blimp.previous + (blimp.current - blimp.previous) * alpha;

    return sampleCells;
  };

  return {
    attach,
    /** The eye's elevation at tick fraction `alpha`. */
    eyeElevation: (alpha: number) =>
      head.prevElevation + (head.elevation - head.prevElevation) * alpha,
    /** The free-look pitch still returning to the body's aim at this frame fraction. */
    freePitch,
    /** The head's heading offset at tick fraction `alpha`, counter-clockwise. */
    headYaw: (alpha: number) =>
      head.prevYaw + (head.yaw - head.prevYaw) * alpha,
    /** The orbit camera's angles. */
    orbit,
    /**
     * The orbit's elevation at tick fraction `alpha` (T-182). The angles are never wrapped (`route` only adds deltas and
     * lerps toward the start angle), so a plain lerp is the shortest path.
     */
    orbitElevation: (alpha: number) =>
      orbitPrev.elevation + (orbit.elevation - orbitPrev.elevation) * alpha,
    /** The orbit's yaw at tick fraction `alpha` (T-182). */
    orbitYaw: (alpha: number) =>
      orbitPrev.yaw + (orbit.yaw - orbitPrev.yaw) * alpha,
    /** The third-person fraction (`mCameraPos`). */
    pos: () => pos.value,
    route,
    sample,
    sampleCells,
    /** The tick fraction {@link sample} reads (`alpha`). */
    sampleInput,
    snap
  };
};

/** The rig type, for modules that hold one. */
export type CameraRig = ReturnType<typeof createCameraRig>;

/**
 * The fixed offset of the debug `focus` view, in scene units: behind (+Z), above, and the point it looks at. The match
 * camera is the original's chase and orbit camera (`frameCamera`, T-151).
 */
export const CAMERA_OFFSET = new Vector3(0, 5, 14);
const LOOK_HEIGHT = 1;

/** What the match rig reads from the match around it. */
export type MatchRigDeps = {
  /** The match's one camera (the world creates it); stable for the rig's life. */
  readonly camera: PerspectiveCamera;
  /** Original controllable projectile definitions from the match content. */
  readonly controlledProjectiles?: ReadonlySet<string>;
  /** The original's key and mouse bindings: first person, the zoomed FOV. */
  readonly controls: {
    /** Reads the accumulated look without consuming the tick's input. */
    readonly pendingLook?: () => {
      readonly pitch: number;
      readonly yaw: number;
    };
    /** Publishes the current lens FOV for the mouse sensitivity script. */
    readonly setCameraFov?: (fov: number) => void;
    readonly view: () => {
      readonly blimp: boolean;
      readonly firstPerson: boolean;
      readonly fov: number;
      readonly freeLook: boolean;
    };
  };
  /** The entity driver's holder of an entity id (`driver.holderOf`). */
  readonly holderOf: (id: number) => Object3D | undefined;
  /** The client of this peer in a networked match, `null` locally. */
  readonly localClient: () => null | number;
  /** The longest frame the match counts as play time, in milliseconds (a longer gap is a stall). */
  readonly maxFrameMs: number;
  /** Whether this page drives this turn's look, excluding spectators and CPU seats. */
  readonly ownsLook?: (client: null | number) => boolean;
  /** The camera values (lever group `camera`). */
  readonly params: CameraParams;
  /**
   * The dev camera's parameter parser (`renderer/dev-camera.ts`), handed over by the debug seam in debug builds only:
   * a production build holds no parser, and `setDevCamera` refuses.
   */
  readonly parseDevCamera?: (text: string) => DevCamera | Error;
  /** The pull-in ray (`botzin_sim_cast_ray`). */
  readonly rayCast: RayCast;
  /** Shakes the camera for an explosion (the effects' `applyShake`); a no-op while the effects are not built. */
  readonly shake: (camera: PerspectiveCamera) => void;
  /** The engine's viewport, through the scene's context. */
  readonly viewport: Pick<EngineViewport, 'current' | 'subscribe'>;
};

/**
 * The match camera rig (camera-rigs.md): the camera, its projection, the director and the chase and orbit poses, over the
 * head, orbit and third-person state of {@link createCameraRig}. It is the body's former `frameCamera` and the code around
 * it (T-385); every rule keeps the citation it had.
 */
// spec: docs/specs/game/engine/camera-rigs.md#the-contract
export const createMatchRig = (deps: MatchRigDeps) => {
  const { camera, controls, holderOf, maxFrameMs, params, rayCast, viewport } =
    deps;
  /** The camera's head, orbit and third-person state (T-151). */
  const state = createCameraRig(params);

  const director = createCameraDirector();
  /** The mode with the turn of the snapshot it was computed from, read as one (T-188). */
  const readout = createModeReadout();
  /** What the rig reads of a snapshot, refilled in place. */
  const rigState = {
    entity: undefined as EntityView | undefined,
    follow: false,
    id: null as null | number,
    kind: 'bot' as 'bot' | 'other',
    mode: 'bot' as CameraMode,
    pitch: 0,
    projectileControl: false,
    ready: false,
    start: { elevation: 0, yaw: 0 },
    turn: 0
  };
  const cameraPose: CameraPose = { forward: [0, 0, 0], position: [0, 0, 0] };
  const cameraScratch = {
    end: [0, 0, 0] as Vec3,
    far: [0, 0, 0] as Vec3,
    vec: [0, 0, 0] as Vec3
  };
  /** The horizontal FOV last given to the camera, in degrees. */
  const applied = { horizontal: cameraTaste.horizontalFov };
  /** The original's animated `$cameraFov`, separate from the stored zoom preference. */
  const lens = { horizontal: cameraTaste.horizontalFov };
  const eyeTorque: Vec3 = [0, 0, 0];
  const eyeScene = new Vector3();
  /** The point the camera looks at, refilled by `placeCamera`. */
  const lookTarget = new Vector3();
  const centerTorque: Vec3 = [0, 0, 0];
  // The rig inputs, refilled each frame (T-158).
  const chaseInput = { blimp: 0, elevation: 0, eye: eyeTorque, pos: 0, yaw: 0 };
  const orbitInput = {
    center: centerTorque,
    distance: 0,
    elevation: 0,
    yaw: 0
  };
  /** The fov and aspect the listeners were last told about. */
  const announced = new Float64Array(2);
  let listeners: readonly (() => void)[] = [];
  let projectileCamera: (typeof PROJECTILE_CAMERA)[string];
  let focus: null | number = null;
  /** The camera `?debug&camera=` or `match.camera()` froze (T-096), in Torque coordinates; `null` follows the match. */
  let devCamera: DevCamera | null = null;
  /** A live spectator's free camera: places the camera itself while set. */
  let freeCamera: ((snapshot: RenderSnapshot) => void) | null = null;
  let disposed = false;

  announced[0] = camera.fov;
  announced[1] = camera.aspect;

  /** Tells the listeners once when the projection (fov or aspect) differs from what they last heard. */
  const announce = () => {
    if (announced[0] === camera.fov && announced[1] === camera.aspect) {
      return;
    }

    announced[0] = camera.fov;
    announced[1] = camera.aspect;

    for (const listener of listeners) {
      listener();
    }
  };

  /** Follows the canvas: the aspect of the measured size, and the FOV that keeps the original's horizontal one. */
  const fit = () => {
    const size = viewport.current();

    if (size.deviceWidth === 0 || size.deviceHeight === 0) {
      return;
    }

    camera.aspect = size.deviceWidth / size.deviceHeight;
    // spec: docs/modern-rendering/lens-effects.md#camera-fov-and-camera-shake
    applyMatchFov(camera, lens.horizontal);
    applied.horizontal = lens.horizontal;
    announce();
  };

  const stopViewport = viewport.subscribe(fit);

  /** A networked client that does not hold the turn: its camera orbits the acting bot (T-178). */
  const waitingClient = (snapshot: RenderSnapshot) =>
    deps.localClient() !== null &&
    snapshot.hud.turnClient !== null &&
    snapshot.hud.turnClient !== deps.localClient();

  /** The snapshot's entity with `id`, found by index so no closure or iterator is made per call (T-330). */
  const entityById = (snapshot: RenderSnapshot, id: number) => {
    const { entities: list } = snapshot;

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
    for (let index = 0; index < list.length; index += 1) {
      const candidate = list[index];

      if (candidate?.id === id) {
        return candidate;
      }
    }

    return undefined;
  };

  /**
   * During the end-of-turn sequence, frame a bot between `Armor::onDisabled` and `Destroyed`
   * (`player.cs:1343-1362`). The snapshot lists the dying bot even when it no longer controls the camera.
   */
  // spec: docs/specs/game/scenes/match.md#the-driver
  const dyingBot = (snapshot: RenderSnapshot) => {
    const entities = snapshot.entities;

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a for-of iterator allocates on the camera path (T-330)
    for (let index = 0; index < entities.length; index += 1) {
      const entity = entities[index];

      if (entity?.kind === 'bot' && entity.life === 'dead') {
        return entity;
      }
    }

    return undefined;
  };

  /**
   * What the rig reads of a snapshot: the followed entity and, for a bot, its aim elevation. A projectile starts the
   * orbit along its own orientation, pitched by `cameraRotOffset` (`bin:0x47a473`); after its removal the camera holds
   * that point until the next turn (`createCameraDirector`).
   */
  const rigTarget = (snapshot: RenderSnapshot) => {
    const id = snapshot.camera.follow;
    const entity = id === null ? undefined : entityById(snapshot, id);
    rigState.entity = entity;
    const projectile = entity?.kind === 'projectile';
    rigState.projectileControl =
      projectile &&
      !waitingClient(snapshot) &&
      deps.controlledProjectiles?.has(entity.defId) === true;
    const dying =
      !projectile && deathFocusPhase(snapshot.hud.phase)
        ? dyingBot(snapshot)
        : undefined;

    if (entity !== undefined && projectile) {
      projectileCamera = PROJECTILE_CAMERA[entity.defId];
      director.markSim(
        entity.curr.position[0],
        entity.curr.position[1],
        entity.curr.position[2]
      );
    }

    // The sim names the item `endTurn` spawned as the followed entity until `nextTurn` (`camera.follow`, T-170).
    const mode = director.update(
      projectile && id !== null ? id : -1,
      snapshot.hud.phase,
      entity?.kind === 'item' && id !== null ? id : -1,
      waitingClient(snapshot),
      dying?.id ?? -1
    );

    rigState.mode = mode;
    rigState.turn = snapshot.hud.turnNum;
    rigState.ready = readyStage(snapshot);
    // Recorded with the mode so a readout never pairs it with a newer snapshot's turn (T-188: `received` replaces
    // `latest` between draws).
    readout.record(mode, snapshot.hud.phase, snapshot.hud.turnClient);

    if (mode === 'bot') {
      rigState.id = id;
      rigState.kind = 'bot';
      rigState.pitch = entity?.curr.pitch ?? 0;

      return rigState;
    }

    rigState.id = mode === 'botOrbit' ? id : director.heldId();
    rigState.follow =
      mode !== 'point' && (mode !== 'death' || dying !== undefined);
    rigState.kind = 'other';
    rigState.pitch = 0;

    if (entity !== undefined && mode === 'botOrbit' && entity.kind === 'bot') {
      // The bot's eye rotation plus its `cameraRotOffset` (`player.cs:736`): measured `mRot.x` -0.2499 = -aim 0.35 + 0.1.
      rigState.start.yaw = entity.curr.yaw;
      rigState.start.elevation = entity.curr.pitch - params.botOrbitRotPitch;
    } else if (dying !== undefined && mode === 'death') {
      rigState.start.yaw = dying.curr.yaw;
      rigState.start.elevation = dying.curr.pitch - params.botOrbitRotPitch;
    } else if (entity?.kind === 'item' && mode === 'item') {
      rigState.start.yaw = entity.curr.yaw;
      rigState.start.elevation = entity.curr.pitch - params.itemRotPitch;
    } else if (entity !== undefined && projectile) {
      rigState.start.yaw = entity.curr.yaw;
      rigState.start.elevation =
        entity.curr.pitch - (projectileCamera?.pitch ?? params.orbitRotPitch);
    }

    return rigState;
  };

  // Owner, 2026-12-04: remember only the local Move. Reconcile against the pose actually returned
  // for that tick before leading an interpolated body angle. A different tick or cut discards the lead.
  const routed = {
    alive: false,
    followed: null as null | number,
    free: false,
    id: null as null | number,
    pitch: 0,
    tick: -1,
    turn: -1,
    visible: false,
    yaw: 0
  };

  // The unshown difference between the last free-look draw and the tick head, in body-relative
  // coordinates. Returning the mouse to body control must start from the eye the player saw.
  const release = {
    held: false,
    id: null as null | number,
    pitch: 0,
    previousPitch: 0,
    previousYaw: 0,
    tick: -1,
    turn: -1,
    yaw: 0
  };

  // Pending input already present on the first draw of a discontinuous camera move.
  const cutLook = { pitch: 0, tick: -1, yaw: 0 };

  /** Mouse look of one tick: the head, the orbit angles, and what the simulation gets (`CameraRig.route`). */
  const routeLook = (
    snapshot: RenderSnapshot,
    sample: { readonly pitch: number; readonly yaw: number }
  ) => {
    // spec: docs/specs/game/engine/camera-rigs.md#the-ready-stage
    // The sim locks the bots until `startTurn` (`game.cs:227`); the camera takes no look, free look, blimp or first person.
    routed.tick = -1;
    cutLook.tick = -1;
    if (readyStage(snapshot)) {
      release.tick = -1;
      return state.route(rigTarget(snapshot), NO_LOOK, false, false, false);
    }

    const view = controls.view();

    const target = rigTarget(snapshot);
    routed.followed = snapshot.camera.follow;
    routed.alive = target.entity?.life === 'alive';
    routed.visible = (target.entity?.opacity ?? 0) > 0;
    routed.id = target.id;
    routed.tick = snapshot.tick + 1;
    routed.turn = snapshot.hud.turnNum;
    // player_move::move_of decodes the sampled f32 on the Move lattice again. Some rounded
    // floats land one code lower on that pass. The head and orbit consume the sampled value directly.
    const bodyLook = target.kind === 'bot' && !view.freeLook;
    routed.pitch = bodyLook ? quantiseAngle(sample.pitch) : sample.pitch;
    routed.yaw = bodyLook ? quantiseAngle(sample.yaw) : sample.yaw;
    routed.free = view.freeLook;

    if (
      !view.freeLook &&
      target.kind === 'bot' &&
      release.tick === snapshot.tick &&
      release.turn === routed.turn &&
      release.id === target.id
    ) {
      release.held = false;
      release.previousYaw = release.yaw;
      release.previousPitch = release.pitch;
      release.yaw *= params.headDecay;
      release.pitch *= 1 - params.headDecay;
      release.tick = routed.tick;
    } else {
      release.tick = -1;
    }

    return state.route(
      target,
      sample,
      view.freeLook,
      view.firstPerson,
      view.blimp
    );
  };

  /** Puts the three.js camera at a Torque pose. */
  const placeCamera = (pose: CameraPose, pastVertical: boolean) => {
    // Torque `(x, y, z)` to scene `(x, z, -y)`, as `toScene`, without its array.
    const px = pose.position[0];
    const py = pose.position[2];
    const pz = -pose.position[1];

    // WHY: field stores and `lookAt(Vector3)`, not `set(a, b, c)`/`lookAt(a, b, c)`: a call that is not inlined boxes each double (T-330).
    // The blimp can pitch past vertical. Keep the same roll as Rz(yaw) * Rx(pitch) on both sides of the pole.
    camera.up.set(0, pastVertical ? -1 : 1, 0);
    camera.position.x = px;
    camera.position.y = py;
    camera.position.z = pz;
    lookTarget.x = px + pose.forward[0];
    lookTarget.y = py + pose.forward[2];
    lookTarget.z = pz - pose.forward[1];
    // `camera.lookAt` on numbers: three's call boxes doubles per frame (`camera-look.ts`, bit-identical).
    lookCameraAt(camera, lookTarget);
  };

  const controlNode = createControlEye();

  /** Writes the world position of a bot holder's `Eye` node (its render eye transform) into `eyeTorque`. */
  const eyeOf = (holder: Object3D) => {
    const eye = controlNode(holder);

    eyeScene.setFromMatrixPosition(eye.matrixWorld);
    // `sceneToTorque` without its arrays: scene `(x, y, z)` is Torque `(x, -z, y)`.
    eyeTorque[0] = eyeScene.x;
    eyeTorque[1] = -eyeScene.z;
    eyeTorque[2] = eyeScene.y;
  };

  /**
   * The match camera. A bot is followed by the own-turn chase camera (`ShapeBase::getCameraTransform`, `bin:0x4bcc30`):
   * behind the eye along the eye's aim, pulled in by a ray, or the eye itself in first person. A projectile is followed
   * by the orbit camera. The debug `focus` keeps its fixed offset. The blimp applies to either live camera path, and
   * the active horizontal lens comes from `update`.
   */
  // spec: docs/specs/networking/classic-directory.md#live-spectators
  const frame = (snapshot: RenderSnapshot) => {
    // WHY: the match camera is computed every frame even while the free camera is on, so the director, the readout and the
    // orbit state keep advancing and leaving the free camera resumes exactly where a spectator without one would be.
    matchFrame(snapshot);

    // The care package's focus (`item` mode) belongs to the match camera even in the free camera.
    if (
      freeCamera !== null &&
      !(devCamera === null && focus === null && rigState.mode === 'item')
    ) {
      freeCamera(snapshot);
    }
  };

  /** The match camera's pose for `snapshot`; the free camera overrides what this writes (see `frame`). */
  const matchFrame = (snapshot: RenderSnapshot) => {
    if (devCamera !== null) {
      applyDevCamera(camera, devCamera);
      announce();

      return;
    }

    const target = focus === null ? rigTarget(snapshot) : undefined;
    const holder =
      target?.mode === 'point' || (target?.mode === 'death' && !target.follow)
        ? undefined
        : holderOf(focus ?? target?.id ?? -1);

    // A completed death and a picked-up item keep their last centre, like the impact point.
    if (
      holder === undefined &&
      target?.mode !== 'point' &&
      target?.mode !== 'death' &&
      target?.mode !== 'item'
    ) {
      return;
    }

    const horizontal = lens.horizontal;

    // Set on a change only, so the Inspector's camera field (a dev tool) keeps a value it sets.
    if (horizontal !== applied.horizontal) {
      applied.horizontal = horizontal;
      camera.fov = verticalFov(horizontal, camera.aspect);
      camera.updateProjectionMatrix();
      announce();
    }

    if (focus !== null && holder !== undefined) {
      camera.position.copy(holder.position).add(CAMERA_OFFSET);
      camera.up.set(0, 1, 0);
      camera.lookAt(
        holder.position.x,
        holder.position.y + LOOK_HEIGHT,
        holder.position.z
      );

      return;
    }

    if (target === undefined) {
      return;
    }

    state.attach(target);
    // A point orbit keeps framing the impact even when the simulation starts following
    // the invisible bot. Only a cut of the camera's own subject invalidates its look.
    const entity = target.entity;
    const cut =
      routed.tick === snapshot.tick &&
      entity?.kind === 'bot' &&
      entity.life === 'alive' &&
      (target.mode === 'bot' || target.mode === 'botOrbit') &&
      ((routed.followed === entity.id && !routed.alive) ||
        (entity.opacity === 0 &&
          (routed.followed !== entity.id || routed.visible))) &&
      (routed.id !== target.id ||
        entity.curr.position[0] !== entity.prev.position[0] ||
        entity.curr.position[1] !== entity.prev.position[1] ||
        entity.curr.position[2] !== entity.prev.position[2]);
    const mouse =
      params.immediateLook &&
      !target.ready &&
      !waitingClient(snapshot) &&
      (deps.ownsLook?.(snapshot.hud.turnClient) ?? true) &&
      (target.mode === 'bot' ||
        target.mode === 'botOrbit' ||
        target.mode === 'point')
        ? controls.pendingLook?.()
        : undefined;
    const pending = cut ? undefined : mouse;
    if (cut && mouse && cutLook.tick !== snapshot.tick) {
      cutLook.tick = snapshot.tick;
      cutLook.pitch = mouse.pitch;
      cutLook.yaw = mouse.yaw;
    }
    const sameMove =
      routed.tick === snapshot.tick &&
      routed.id === target.id &&
      routed.turn === snapshot.hud.turnNum;
    let pastVertical = false;

    if (target.kind === 'bot' && holder !== undefined) {
      eyeOf(holder);
      // spec: docs/research/hud-allocation.md (T-331 `rig.sample`: the readouts in one Float64Array, no boxed returns)
      state.sampleInput.alpha = snapshot.alpha;

      const cells = state.sample();

      chaseInput.elevation = cells[SAMPLE_EYE_ELEVATION] ?? 0;
      chaseInput.blimp = cells[SAMPLE_BLIMP] ?? 0;
      chaseInput.pos = cells[SAMPLE_POS] ?? 0;
      chaseInput.yaw = holder.rotation.y + (cells[SAMPLE_HEAD_YAW] ?? 0);
      if (
        pending &&
        entity?.life === 'alive' &&
        snapshot.hud.phase === 'active'
      ) {
        // A released key does not rewind the last free-look Move. Its return starts when
        // routeLook advances the head on the first body-controlled tick.
        const freeMove = sameMove && routed.free;
        if (controls.view().freeLook) {
          if (freeMove && routed.yaw !== 0)
            chaseInput.yaw = holder.rotation.y + state.headYaw(1);
          chaseInput.yaw =
            holder.rotation.y +
            clamp(
              chaseInput.yaw - holder.rotation.y - pending.yaw,
              MAX_FREELOOK
            );
          if (freeMove && routed.pitch !== 0)
            chaseInput.elevation = state.eyeElevation(1);
          chaseInput.elevation = clamp(
            chaseInput.elevation - pending.pitch,
            LOOK_LIMIT
          );
          release.held = true;
          release.tick = snapshot.tick;
          release.id = target.id;
          release.turn = snapshot.hud.turnNum;
          release.yaw =
            chaseInput.yaw -
            holder.rotation.y +
            quantiseAngle(pending.yaw) -
            state.headYaw(1);
          release.pitch =
            chaseInput.elevation -
            entity.curr.pitch +
            quantiseAngle(pending.pitch) -
            state.freePitch.current;
          release.previousYaw = release.yaw;
          release.previousPitch = release.pitch;
        } else {
          const { curr, prev } = entity;
          const sameRelease =
            release.tick === snapshot.tick &&
            release.id === target.id &&
            release.turn === snapshot.hud.turnNum;
          const returning = state.freePitch;
          const headAlpha =
            freeMove || (sameRelease && release.held) ? 1 : snapshot.alpha;
          if (headAlpha === 1)
            chaseInput.yaw = holder.rotation.y + state.headYaw(1);
          if (sameRelease)
            chaseInput.yaw +=
              release.previousYaw +
              (release.yaw - release.previousYaw) * snapshot.alpha;
          const yawDelta = Math.atan2(
            Math.sin(curr.yaw - prev.yaw),
            Math.cos(curr.yaw - prev.yaw)
          );
          // A rejected Move or a correction keeps the driver's interpolated heading.
          if (
            sameMove &&
            !routed.free &&
            Math.abs(yawDelta + routed.yaw) < 0.000001
          )
            chaseInput.yaw += yawDelta * (1 - snapshot.alpha);
          chaseInput.yaw -= quantiseAngle(pending.yaw);
          // The acting player's aim is the simulation pitch. Take non-mouse changes at frame alpha.
          const pitch =
            sameMove &&
            !routed.free &&
            routed.pitch !== 0 &&
            Math.abs(
              clamp(prev.pitch - routed.pitch, LOOK_LIMIT) - curr.pitch
            ) < 0.000001
              ? curr.pitch
              : prev.pitch + (curr.pitch - prev.pitch) * snapshot.alpha;
          chaseInput.elevation = clamp(
            pitch -
              quantiseAngle(pending.pitch) +
              returning.previous +
              (returning.current - returning.previous) * headAlpha +
              (sameRelease
                ? release.previousPitch +
                  (release.pitch - release.previousPitch) * snapshot.alpha
                : 0),
            LOOK_LIMIT
          );
        }
      }
      if (cut && mouse && snapshot.hud.phase === 'active') {
        const yaw = mouse.yaw - cutLook.yaw;
        const pitch = mouse.pitch - cutLook.pitch;
        if (controls.view().freeLook) {
          chaseInput.yaw =
            holder.rotation.y +
            clamp(chaseInput.yaw - holder.rotation.y - yaw, MAX_FREELOOK);
          chaseInput.elevation = clamp(
            chaseInput.elevation - pitch,
            LOOK_LIMIT
          );
        } else {
          chaseInput.yaw -= quantiseAngle(yaw);
          chaseInput.elevation = clamp(
            chaseInput.elevation - quantiseAngle(pitch),
            LOOK_LIMIT
          );
        }
      }
      pastVertical =
        chaseInput.pos !== 0 &&
        chaseInput.elevation - chaseInput.blimp * params.blimpPitch <
          -Math.PI / 2;
      thirdPersonPose(params, rayCast, cameraScratch, chaseInput, cameraPose);
      // `renderFirstPerson = "0"` (`player.cs:582`): the controlled bot is not drawn from its own eye.
      holder.visible &&= cells[SAMPLE_POS] !== 0;
    } else {
      if (holder !== undefined) {
        // `Camera::processTick`: the centre is the orbited object's render eye transform (stock `camera.cc:198`).
        if (target.mode === 'botOrbit' || target.mode === 'death') {
          eyeOf(holder);
          director.remember(eyeTorque[0], eyeTorque[1], eyeTorque[2]);
        } else if (target.mode === 'object' || target.mode === 'item') {
          director.remember(
            holder.position.x,
            -holder.position.z,
            holder.position.y
          );
        }
      }

      centerTorque[0] = director.center[0];
      centerTorque[1] = director.center[1];
      centerTorque[2] = director.center[2];
      state.sampleInput.alpha = snapshot.alpha;

      const cells = state.sample();

      // Camera::validateEyePoint (`bin:0x47a606`, `0x47a6d1`) pitches the ray with the blimp view and raises its centre.
      const blimp = cells[SAMPLE_BLIMP] ?? 0;

      centerTorque[2] += blimp * params.blimpHeight;
      orbitInput.elevation =
        (cells[SAMPLE_ORBIT_ELEVATION] ?? 0) - blimp * params.blimpPitch;
      pastVertical = orbitInput.elevation < -Math.PI / 2;
      orbitInput.yaw = cells[SAMPLE_ORBIT_YAW] ?? 0;
      if (mouse) {
        // Moving the centre does not rewind an orbit angle already accepted by the rig.
        const pitch = mouse.pitch - (cut ? cutLook.pitch : 0);
        const yaw = mouse.yaw - (cut ? cutLook.yaw : 0);
        const elevation =
          sameMove && routed.pitch !== 0
            ? state.orbit.elevation
            : (cells[SAMPLE_ORBIT_ELEVATION] ?? 0);
        orbitInput.elevation =
          clamp(elevation - pitch, ORBIT_MAX_PITCH) - blimp * params.blimpPitch;
        orbitInput.yaw =
          (sameMove && routed.yaw !== 0 ? state.orbit.yaw : orbitInput.yaw) -
          yaw;
        pastVertical = orbitInput.elevation < -Math.PI / 2;
      }
      // `max - min` of the orbited object's datablock: the bot (player.cs:586), an item (item.cs:182), the projectile.
      orbitInput.distance =
        target.mode === 'botOrbit' || target.mode === 'death'
          ? params.botMaxDist - params.botMinDist
          : target.mode === 'item'
            ? params.itemMaxDist - params.itemMinDist
            : (projectileCamera?.distance ??
              params.orbitMaxDist - params.orbitMinDist);
      orbitPose(params, rayCast, cameraScratch, orbitInput, cameraPose);
    }

    placeCamera(cameraPose, pastVertical);

    // An explosion shakes the control object's render transform only in first person (`Player::interpolateTick`,
    // `player.cc:1176`: `connection->isFirstPerson()`, `mCameraPos == 0`), so a chase camera does not shake.
    if (target.kind === 'bot' && state.pos() === 0) {
      deps.shake(camera);
    }
  };

  return {
    /** The horizontal FOV last given to the camera, in degrees (a field, read in place). */
    applied,
    /** The match's camera. */
    camera,
    /** Cuts: the next draw shows the state with no blend from the old pose (INV-PLATFORM-007). */
    cut: () => {
      release.tick = -1;
      routed.tick = -1;
      state.snap(controls.view().firstPerson);
    },
    /** Whether `?camera=` or `match.camera()` froze the camera. */
    devCameraFrozen: () => devCamera !== null,
    /** Stops following the viewport and drops the listeners; a second call does nothing. */
    dispose: () => {
      if (disposed) {
        return;
      }

      disposed = true;
      stopViewport();
      listeners = [];
    },
    /** Takes the canvas size now (the first fit of a scene, after its warm-up). */
    fit,
    /** Places the camera for `snapshot`: the chase, orbit or point camera, the dev camera, or the debug focus. */
    frame,
    /** Calls `listener` once each time the camera's projection changes; returns the unsubscribe. */
    onCameraChange: (listener: () => void) => {
      listeners = [...listeners, listener];

      return () => {
        listeners = listeners.filter((entry) => entry !== listener);
      };
    },
    /** The director's mode with the turn of the snapshot it came from. */
    readout,
    routeLook,
    /** Sets or clears the frozen dev camera from its parameter text; a bad text is returned and changes nothing. */
    setDevCamera: (value: null | string) => {
      if (value === null) {
        devCamera = null;
        applyMatchFov(camera, cameraTaste.horizontalFov);
        applied.horizontal = cameraTaste.horizontalFov;
        announce();

        return null;
      }

      const parsed =
        deps.parseDevCamera?.(value) ??
        new Error('the dev camera is a debug build feature');

      if (parsed instanceof Error) {
        return parsed;
      }

      devCamera = parsed;

      return null;
    },
    /** Points the camera at one entity until cleared with `null` (debug). */
    setFocus: (id: null | number) => {
      focus = id;
    },
    /**
     * A live spectator's free camera: `place` positions the camera each frame after the match camera has run (the match
     * camera stays in `item` mode); `null` gives the match camera back with a cut.
     */
    setFreeCamera: (place: ((snapshot: RenderSnapshot) => void) | null) => {
      const leaving = place === null && freeCamera !== null;

      freeCamera = place;

      // Leaving cuts, so the next draw shows the match state with no blend from the free pose (INV-PLATFORM-007).
      if (leaving) {
        state.snap(controls.view().firstPerson);
      }
    },
    /** The head, orbit and third-person state, for the debug seam. */
    state,
    /** Once per frame, before the sim: advances the zoom lens towards the requested FOV. */
    update: (info: FrameInfo) => {
      const view = controls.view();
      const target = view.firstPerson
        ? Math.max(MIN_CAMERA_FOV, Math.min(view.fov, MAX_CAMERA_FOV))
        : cameraTaste.horizontalFov;

      if (lens.horizontal === target) {
        return;
      }

      // GameUpdateCameraFov (bin:0x4833a0, 0x483403..0x483453): 90 degrees per zoomSpeed milliseconds.
      const delta = Math.min(
        (info.time[FRAME_DELTA_S] ?? 0) * 1000,
        maxFrameMs
      );
      const step =
        params.zoomSpeedMs === 0 || delta <= 0
          ? Infinity
          : (90 * delta) / params.zoomSpeedMs;

      lens.horizontal =
        lens.horizontal > target
          ? Math.max(target, lens.horizontal - step)
          : Math.min(target, lens.horizontal + step);
      controls.setCameraFov?.(lens.horizontal);
    }
  };
};

/** The match rig, for modules that hold one. */
export type MatchRig = ReturnType<typeof createMatchRig>;
