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
