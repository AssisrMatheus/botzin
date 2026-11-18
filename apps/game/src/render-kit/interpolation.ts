// Render interpolation between the last two simulated ticks (ADR 0006): `lerp(prev, curr, alpha)`, with yaw
// taking the short arc (ADR 0011 review, item 6). Pure functions over snapshot poses.
import type { Pose, Vec3 } from '@botzin/snapshot/types';

const TURN = Math.PI * 2;

/** Linear interpolation. */
export const lerp = (from: number, to: number, alpha: number) =>
  from + (to - from) * alpha;

/** Interpolates an angle in radians along the shorter arc, so a heading never spins the long way round. */
export const lerpAngle = (from: number, to: number, alpha: number) => {
  const difference = ((((to - from) % TURN) + TURN + Math.PI) % TURN) - Math.PI;

  return from + difference * alpha;
};

/** Draws a pose between `prev` and `curr`. */
export const blendPose = (prev: Pose, curr: Pose, alpha: number) =>
  ({
    pitch: lerp(prev.pitch, curr.pitch, alpha),
    position: [
      lerp(prev.position[0], curr.position[0], alpha),
      lerp(prev.position[1], curr.position[1], alpha),
      lerp(prev.position[2], curr.position[2], alpha)
    ] satisfies Vec3,
    yaw: lerpAngle(prev.yaw, curr.yaw, alpha)
  }) satisfies Pose;

/** Torque `(x, y, z)` (Z up, Y forward) as three.js `(x, z, -y)`, the mapping the terrain mesh uses. */
export const toScene = ([x, y, z]: Vec3) => [x, z, -y] as const;

/** Where {@link blendPoseInto} writes: one pose reused by every call, so a frame allocates none. */
export type PoseScratch = {
  /** The blend fraction {@link blendPoseInto} reads, written by the caller (a field: a double argument would be boxed, T-340). */
  alpha: number;
  pitch: number;
  position: [number, number, number];
  yaw: number;
};

/** A scratch for {@link blendPoseInto}. */
export const createPoseScratch = (): PoseScratch => ({
  alpha: 0,
  pitch: 0,
  position: [0, 0, 0],
  yaw: 0
});

/** {@link blendPose} written into `out` (the same values), for the per-frame path. */
export const blendPoseInto = (out: PoseScratch, prev: Pose, curr: Pose) => {
  const { alpha } = out;

  // `lerp` and `lerpAngle` written inline: each call with double arguments is a heap number per argument when not inlined (T-340).
  out.pitch = prev.pitch + (curr.pitch - prev.pitch) * alpha;
  out.position[0] =
    prev.position[0] + (curr.position[0] - prev.position[0]) * alpha;
  out.position[1] =
    prev.position[1] + (curr.position[1] - prev.position[1]) * alpha;
  out.position[2] =
    prev.position[2] + (curr.position[2] - prev.position[2]) * alpha;
  out.yaw =
    prev.yaw +
    (((((curr.yaw - prev.yaw) % TURN) + TURN + Math.PI) % TURN) - Math.PI) *
      alpha;

  return out;
};
