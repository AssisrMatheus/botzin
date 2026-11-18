// The match camera's rules (T-151), as pure functions over numbers in Torque coordinates (`docs/research/camera.md`
// has the evidence for every value). Presentation only: nothing here is read by the simulation, and the sim sees the
// camera only through the pull-in ray (`botzin_sim_cast_ray`).
//
// Conventions of the port, not the original's: a heading is counter-clockwise from above and an elevation is positive
// up, as the simulation stores them (`flight.rs` `aim_vector`: forward `(-sin yaw cos pitch, cos yaw cos pitch, sin pitch)`).
// The original's `Move` carries the opposite signs (positive yaw is a right turn, positive pitch looks down:
// stock `m_matF_set_euler`, `mMath_C.cc:203-262`, same code at `bin:0x5a6520`). Since T-152 the simulation takes the
// `Move` in those signs (`player_physics.rs` `look`), so `route` hands it the mouse deltas as they are.

import { hypot3 } from '../../effects/hypot.ts';

/** The camera values (the lever group `camera`, `renderer/camera-params.ts`). */
export type CameraParams = {
  readonly botMaxDist: number;
  readonly botMinDist: number;
  readonly botOrbitRotPitch: number;
  readonly cameraRadius: number;
  readonly cameraSpeed: number;
  readonly collisionAdjust: number;
  readonly headDecay: number;
  readonly itemMaxDist: number;
  readonly itemMinDist: number;
  readonly itemRotPitch: number;
  readonly orbitFollowIdleTicks: number;
  readonly orbitFollowLerp: number;
  readonly orbitMaxDist: number;
  readonly orbitMinDist: number;
  readonly orbitRotPitch: number;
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
  input: { elevation: number; eye: Vec3; pos: number; yaw: number },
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

  vec[0] = -out.forward[0] * distance;
  vec[1] = -out.forward[1] * distance;
  vec[2] = -out.forward[2] * distance;
  end[0] = eye[0] + vec[0];
  end[1] = eye[1] + vec[1];
  end[2] = eye[2] + vec[2];
  out.position[0] = end[0];
  out.position[1] = end[1];
  out.position[2] = end[2];

  if (input.pos === 0) {
    out.position[0] = eye[0];
    out.position[1] = eye[1];
    out.position[2] = eye[2];

    return out;
  }

  cast.into(eye, end, rayCells);

  const t = rayCells[0] ?? -1;

  if (t < 0) {
    return out;
  }

  // `hypot3` is `Math.hypot` without the varargs call (`effects/hypot.ts`, same algorithm, tested equal).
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
  out.position[2] = fraction === 0 ? eye[2] : eye[2] + vec[2] * fraction;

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
  /** Where an orbit starts and, in mode 2, where it points while following; level and facing +Y when absent. */
  readonly start?: { readonly elevation: number; readonly yaw: number };
};

/** Turn phases in which the camera still holds the impact point: from the shot to `nextTurn` (`game.cs:195`). */
const HOLD_PHASES: ReadonlySet<string> = new Set(['ending', 'flying']);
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
     * orbits the acting bot instead of chasing it.
     */
    update: (
      projectileId: number,
      phase: string,
      itemId = -1,
      waiting = false
    ): CameraMode => {
      if (projectileId >= 0) {
        mode = 'object';
        heldId = projectileId;
      } else if (itemId >= 0 && phase === 'ending') {
        mode = 'item';
        heldId = itemId;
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
      if (waiting && mode === 'bot') {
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

/** The cells of `rig.sample(alpha)`: the eye elevation, head yaw, orbit elevation, orbit yaw and third-person fraction. */
export const SAMPLE_EYE_ELEVATION = 0;
export const SAMPLE_HEAD_YAW = 1;
export const SAMPLE_ORBIT_ELEVATION = 2;
export const SAMPLE_ORBIT_YAW = 3;
export const SAMPLE_POS = 4;
const SAMPLE_CELLS = 5;

/** Creates the camera state: the head, the orbit angles and the third-person fraction. */
export const createCameraRig = (params: CameraParams) => {
  // The head, in the port's signs: `headYaw` counter-clockwise from the body, `elevation` up (`Player+0x83c`, `+0x840`).
  const head = { elevation: 0, prevElevation: 0, prevYaw: 0, yaw: 0 };
  const orbit = { elevation: 0, yaw: 0 };
  // The orbit angles of the tick before, so a frame between two ticks draws a smooth turn (T-182). Kept apart from
  // `orbit`, which stays the plain state the debug seam copies.
  const orbitPrev = { elevation: 0, yaw: 0 };
  // `Camera+0x7b4`: ticks since the mouse last moved the orbit, `0x9c` at `setOrbitMode` (`bin:0x47b3e3`).
  let idle = 0;
  let controlled: null | number = null;
  let orbiting: null | number = null;
  // The third-person fraction lives in a field: a captured `let` double is a new heap number per write, and a typed-array read needs `?? 0`, which boxes it (T-331, T-340).
  const pos = { value: 0 };
  /** The cells {@link sample} writes, one array per rig. */
  const sampleCells = new Float64Array(SAMPLE_CELLS);
  /** The tick fraction {@link sample} reads, written by the caller: a field, not an argument, which would be boxed (T-340). */
  const sampleInput = { alpha: 0 };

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
    freeLook: boolean
  ) => {
    if (target.kind === 'other') {
      orbitPrev.yaw = orbit.yaw;
      orbitPrev.elevation = orbit.elevation;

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

    orbiting = null;

    if (controlled !== target.id) {
      controlled = target.id;
      head.yaw = 0;
      head.elevation = target.pitch;
      head.prevYaw = 0;
      head.prevElevation = target.pitch;
    }

    head.prevYaw = head.yaw;
    head.prevElevation = head.elevation;

    if (freeLook) {
      head.yaw = clamp(head.yaw - look.yaw, MAX_FREELOOK);
      head.elevation = clamp(head.elevation - look.pitch, LOOK_LIMIT);

      return NO_LOOK;
    }

    head.yaw *= params.headDecay;
    head.elevation += (target.pitch - head.elevation) * params.headDecay;

    return look;
  };

  /** Moves the third-person fraction towards 1 (or 0 in first person) by `cameraSpeed` per second. */
  const advance = (seconds: number, firstPerson: boolean) => {
    const current = pos.value;

    pos.value = firstPerson
      ? Math.max(0, current - params.cameraSpeed * seconds)
      : Math.min(1, current + params.cameraSpeed * seconds);

    return pos.value;
  };

  /**
   * The five tick-fraction readouts in one call, written into {@link RigSample} cells: the getters below return doubles,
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

    return sampleCells;
  };

  return {
    advance,
    /** The eye's elevation at tick fraction `alpha`. */
    eyeElevation: (alpha: number) =>
      head.prevElevation + (head.elevation - head.prevElevation) * alpha,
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
    sampleInput
  };
};

/** The rig type, for modules that hold one. */
export type CameraRig = ReturnType<typeof createCameraRig>;
