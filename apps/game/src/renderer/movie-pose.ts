import type { MoviePose } from '@botzin/movie/movie-wasm';

// Torque to three.js for a movie pose (T-110). The Rust movie module returns Torque axes (X right, Y forward, Z up)
// and Torque's rotation matrix; the scene uses the terrain's axes `(x, z, -y)` (`placeStatic`, `match-statics.ts`).
import { Matrix4 } from 'three/webgpu';

/** A movie pose as a three.js transform, for a holder whose `matrixAutoUpdate` is off. */
export const movieMatrix = (pose: MoviePose, target = new Matrix4()) => {
  const [x, y, z] = pose.position;
  const [
    m00 = 1,
    m01 = 0,
    m02 = 0,
    m10 = 0,
    m11 = 1,
    m12 = 0,
    m20 = 0,
    m21 = 0,
    m22 = 1
  ] = pose.rotation;

  // `C R C^T` with `C` sending `(x, y, z)` to `(x, z, -y)`: Torque's `m[row][column]` becomes three.js's row `r`
  // of axis `(x, z, -y)`. `Matrix4.set` takes its arguments row by row.
  return target.set(
    m00,
    m02,
    -m01,
    x,
    m20,
    m22,
    -m21,
    z,
    -m10,
    -m12,
    m11,
    -y,
    0,
    0,
    0,
    1
  );
};
