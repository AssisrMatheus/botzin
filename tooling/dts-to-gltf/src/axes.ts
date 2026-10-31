/**
 * Torque is right-handed with +X right, +Y forward and +Z up (stock `Player` moves along matrix column 1; the eye
 * node's column 1 is the view direction). glTF is right-handed with +Y up and a model that faces +Z, so its own
 * right is -X. The map `(x, y, z) -> (-x, z, y)` is a 180 degree turn about the axis `(0, 1, 1) / sqrt(2)`:
 * determinant +1, no mirroring, so winding and normals need no change.
 */
export const Z_UP_TO_Y_UP = [0, Math.SQRT1_2, Math.SQRT1_2, 0] as const;

/** Maps a Torque point or direction to glTF axes (the rotation `Z_UP_TO_Y_UP`). */
export const toYUp = (x: number, y: number, z: number) => [-x, z, y] as const;

/** Hamilton product of two `[x, y, z, w]` quaternions. */
export const multiplyQuaternions = (
  a: readonly number[],
  b: readonly number[]
) => {
  const [ax = 0, ay = 0, az = 0, aw = 1] = a;
  const [bx = 0, by = 0, bz = 0, bw = 1] = b;

  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz
  ] as const;
};
