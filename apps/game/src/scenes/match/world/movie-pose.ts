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
  // of axis `(x, z, -y)`. Written into the elements (column major) as `Matrix4.set` would, row by row: `set` takes sixteen
  // arguments, which a tier that has not optimised it boxes (T-329).
  const te = target.elements;

  te[0] = m00;
  te[4] = m02;
  te[8] = -m01;
  te[12] = x;
  te[1] = m20;
  te[5] = m22;
  te[9] = -m21;
  te[13] = z;
  te[2] = -m10;
  te[6] = -m12;
  te[10] = m11;
  te[14] = -y;
  te[3] = 0;
  te[7] = 0;
  te[11] = 0;
  te[15] = 1;

  return target;
};
