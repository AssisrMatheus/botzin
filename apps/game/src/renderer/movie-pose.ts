import type { MoviePose } from '@botzin/movie/movie-wasm';

// Torque to three.js for a movie pose (T-110). The Rust movie module returns Torque axes (X right, Y forward, Z up)
// and Torque's rotation matrix; the scene uses the terrain's axes `(x, z, -y)` (`placeStatic`, `match-statics.ts`).
import { Matrix4 } from 'three/webgpu';

/** A movie pose as a three.js transform, for a holder whose `matrixAutoUpdate` is off. */
export const movieMatrix = (pose: MoviePose, target = new Matrix4()) => {
  // Indexed reads, not array destructuring: destructuring runs the iterator protocol, an allocation per frame (T-158).
  const { position, rotation } = pose;
  const x = position[0];
  const y = position[1];
  const z = position[2];
  const m00 = rotation[0] ?? 1;
  const m01 = rotation[1] ?? 0;
  const m02 = rotation[2] ?? 0;
  const m10 = rotation[3] ?? 0;
  const m11 = rotation[4] ?? 1;
  const m12 = rotation[5] ?? 0;
  const m20 = rotation[6] ?? 0;
  const m21 = rotation[7] ?? 0;
  const m22 = rotation[8] ?? 1;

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
