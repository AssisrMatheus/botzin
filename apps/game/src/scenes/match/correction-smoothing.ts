// Rollback correction smoothing (T-516). When a rollback changes an entity's pose at a tick the renderer already drew,
// the difference between the old and the corrected timeline at that tick becomes a display offset that decays to zero,
// so the entity slides to its corrected place instead of snapping. Presentation only: the offset lives on the driver's
// entity object and never reaches the simulation (INV-PLATFORM-007).
//
// No flag is needed to find a correction: the simulation's `prev` is the real state one tick earlier (`render.rs`
// `entities`), so without a rollback a snapshot of the same tick repeats the last one, and a snapshot one tick on has a
// `prev` bit-equal to the `curr` last drawn. Any difference is a correction.
import type { Pose } from '@botzin/snapshot/types';

import type { PoseScratch } from '../../render-kit/interpolation.ts';
import type { NetSmoothingParams } from './correction-params.ts';

const TURN = Math.PI * 2;

/** The shorter signed arc from `to` to `from`, in radians. */
const arc = (from: number, to: number) =>
  ((((from - to) % TURN) + TURN + Math.PI) % TURN) - Math.PI;

/**
 * One entity's correction state: the poses it was last drawn between and its display offset. A class with every field
 * set at construction, so every entity's record shares one V8 map (T-419) and the place path allocates nothing.
 */
// spec: docs/specs/game/scenes/match.md#correction-smoothing
export class Correction {
  /** The `curr` pitch last seen. */
  currPitch = 0;
  /** The `curr` position last seen, Torque axes. */
  currX = 0;
  currY = 0;
  /** The `curr` yaw last seen. */
  currYaw = 0;
  currZ = 0;
  /** The display offset added to the drawn pitch. */
  offsetPitch = 0;
  /** The display offset added to the drawn position, Torque axes. */
  offsetX = 0;
  offsetY = 0;
  /** The display offset added to the drawn yaw. */
  offsetYaw = 0;
  offsetZ = 0;
  /** The `prev` pitch last seen. */
  prevPitch = 0;
  /** The `prev` position last seen, Torque axes. */
  prevX = 0;
  prevY = 0;
  /** The `prev` yaw last seen. */
  prevYaw = 0;
  prevZ = 0;
  /** Snaps taken because a correction was larger than `snapDistance` (a debug counter). */
  snaps = 0;
  /** The tick of the snapshot last seen; -1 before the first. */
  tick = -1;
}

/** Clears the display offset: the entity is drawn where the simulation puts it. */
const snap = (state: Correction) => {
  state.offsetX = 0;
  state.offsetY = 0;
  state.offsetZ = 0;
  state.offsetYaw = 0;
  state.offsetPitch = 0;
};

/** Remembers the poses of the snapshot just seen. */
const remember = (state: Correction, tick: number, prev: Pose, curr: Pose) => {
  state.tick = tick;
  state.prevX = prev.position[0];
  state.prevY = prev.position[1];
  state.prevZ = prev.position[2];
  state.prevYaw = prev.yaw;
  state.prevPitch = prev.pitch;
  state.currX = curr.position[0];
  state.currY = curr.position[1];
  state.currZ = curr.position[2];
  state.currYaw = curr.yaw;
  state.currPitch = curr.pitch;
};

/**
 * Takes in an entity's poses at snapshot `tick` and adds any rollback correction to its display offset. The blend
 * fraction is the one `scratch` draws with. Same tick: the correction is `lerp(old - new)` of both poses at that
 * fraction, so the frame draws exactly what it drew before. One tick on: the old `curr` and the new `prev` are the same
 * tick on the two timelines. A wider gap, the first snapshot, `tauMs <= 0` and a correction past `snapDistance` snap.
 */
// spec: docs/specs/game/scenes/match.md#correction-smoothing
export const noteSnapshot = (
  state: Correction,
  tick: number,
  prev: Pose,
  curr: Pose,
  scratch: PoseScratch,
  params: NetSmoothingParams
) => {
  const last = state.tick;

  if (last < 0 || params.tauMs <= 0 || (tick !== last && tick !== last + 1)) {
    snap(state);
    remember(state, tick, prev, curr);

    return;
  }

  let dx: number;
  let dy: number;
  let dz: number;
  let dyaw: number;
  let dpitch: number;

  if (tick === last) {
    const { alpha } = scratch;
    const rest = 1 - alpha;

    dx =
      (state.prevX - prev.position[0]) * rest +
      (state.currX - curr.position[0]) * alpha;
    dy =
      (state.prevY - prev.position[1]) * rest +
      (state.currY - curr.position[1]) * alpha;
    dz =
      (state.prevZ - prev.position[2]) * rest +
      (state.currZ - curr.position[2]) * alpha;
    dyaw =
      arc(state.prevYaw, prev.yaw) * rest +
      arc(state.currYaw, curr.yaw) * alpha;
    dpitch =
      (state.prevPitch - prev.pitch) * rest +
      (state.currPitch - curr.pitch) * alpha;
  } else {
    dx = state.currX - prev.position[0];
    dy = state.currY - prev.position[1];
    dz = state.currZ - prev.position[2];
    dyaw = arc(state.currYaw, prev.yaw);
    dpitch = state.currPitch - prev.pitch;
  }

  remember(state, tick, prev, curr);
  // Without a rollback every difference is exactly zero, so the common path ends here.
  if (dx === 0 && dy === 0 && dz === 0 && dyaw === 0 && dpitch === 0) {
    return;
  }

  const x = state.offsetX + dx;
  const y = state.offsetY + dy;
  const z = state.offsetZ + dz;

  if (x * x + y * y + z * z > params.snapDistance * params.snapDistance) {
    state.snaps += 1;
    snap(state);

    return;
  }

  state.offsetX = x;
  state.offsetY = y;
  state.offsetZ = z;
  state.offsetYaw += dyaw;
  state.offsetPitch += dpitch;
};

/** Decays the display offset by `exp(-dt / tauMs)` for a frame of `step.seconds`. */
export const decayCorrection = (
  state: Correction,
  step: { readonly seconds: number },
  params: NetSmoothingParams
) => {
  if (
    state.offsetX === 0 &&
    state.offsetY === 0 &&
    state.offsetZ === 0 &&
    state.offsetYaw === 0 &&
    state.offsetPitch === 0
  ) {
    return;
  }

  const factor =
    params.tauMs <= 0 ? 0 : Math.exp((-step.seconds * 1000) / params.tauMs);

  state.offsetX *= factor;
  state.offsetY *= factor;
  state.offsetZ *= factor;
  state.offsetYaw *= factor;
  state.offsetPitch *= factor;
};

/** Adds the display offset to the pose `scratch` holds. */
export const applyCorrection = (state: Correction, scratch: PoseScratch) => {
  scratch.position[0] += state.offsetX;
  scratch.position[1] += state.offsetY;
  scratch.position[2] += state.offsetZ;
  scratch.yaw += state.offsetYaw;
  scratch.pitch += state.offsetPitch;
};
