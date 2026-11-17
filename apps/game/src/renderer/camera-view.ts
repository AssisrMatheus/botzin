// The view matrix of a free perspective camera, computed the way three.js r186 does, without its allocation.
// `Camera.updateMatrixWorld` (`three/src/cameras/Camera.js:112`) runs `Matrix4.decompose` and, unless the world matrix is
// unscaled, `Matrix4.compose` again, and `decompose` allocates HeapNumbers on every call (`math/Matrix4.js:decompose`: its
// `length()` calls return numbers). The nameplates need the inverse every frame, and the renderer recomputes it once more
// when it draws, so this repeats the same arithmetic in one function whose numbers stay in locals.
import { type Matrix4, Object3D, type PerspectiveCamera } from 'three/webgpu';

import { createSqrtSlots, sqrtSlot } from './sqrt-slot.ts';

/** The slots of the square roots (`sqrt-slot.ts`). */
const root = createSqrtSlots();

/**
 * Updates `camera.matrix` and `camera.matrixWorld` as `Object3D.updateWorldMatrix(true, false)` does (without the camera's
 * own override, which would decompose), then writes into `view` the matrix `Camera.updateWorldMatrix` would leave in
 * `matrixWorldInverse`: the same numbers bit for bit, `view` being a scratch the caller owns.
 */
export const cameraViewInverse = (camera: PerspectiveCamera, view: Matrix4) => {
  Object3D.prototype.updateWorldMatrix.call(camera, true, false);

  const te = camera.matrixWorld.elements;
  const ve = view.elements;

  // `Matrix4.decompose`: the scale is the length of each basis column, the first negated when the matrix flips.
  const determinant =
    te[0] * (te[5] * te[10] - te[9] * te[6]) -
    te[4] * (te[1] * te[10] - te[9] * te[2]) +
    te[8] * (te[1] * te[6] - te[5] * te[2]);
  let sx = 1;
  let sy = 1;
  let sz = 1;

  if (determinant !== 0) {
    root[0] = te[0] * te[0] + te[1] * te[1] + te[2] * te[2];
    sqrtSlot(root);
    sx = root[1] ?? 0;
    root[0] = te[4] * te[4] + te[5] * te[5] + te[6] * te[6];
    sqrtSlot(root);
    sy = root[1] ?? 0;
    root[0] = te[8] * te[8] + te[9] * te[9] + te[10] * te[10];
    sqrtSlot(root);
    sz = root[1] ?? 0;

    if (determinant < 0) {
      sx = -sx;
    }
  }

  if (sx === 1 && sy === 1 && sz === 1) {
    // `matrixWorldInverse.copy(matrixWorld).invert()`.
    for (let index = 0; index < 16; index += 1) {
      ve[index] = te[index] ?? 0;
    }

    view.invert();

    return view;
  }

  // `matrixWorldInverse.compose(position, quaternion, (1, 1, 1)).invert()` with the quaternion `decompose` found.
  let qx = 0;
  let qy = 0;
  let qz = 0;
  let qw = 1;

  if (determinant !== 0) {
    const invSX = 1 / sx;
    const invSY = 1 / sy;
    const invSZ = 1 / sz;
    const m11 = te[0] * invSX;
    const m21 = te[1] * invSX;
    const m31 = te[2] * invSX;
    const m12 = te[4] * invSY;
    const m22 = te[5] * invSY;
    const m32 = te[6] * invSY;
    const m13 = te[8] * invSZ;
    const m23 = te[9] * invSZ;
    const m33 = te[10] * invSZ;
    const trace = m11 + m22 + m33;

    // `Quaternion.setFromRotationMatrix`.
    if (trace > 0) {
      root[0] = trace + 1;
      sqrtSlot(root);

      const s = 0.5 / (root[1] ?? 0);

      qw = 0.25 / s;
      qx = (m32 - m23) * s;
      qy = (m13 - m31) * s;
      qz = (m21 - m12) * s;
    } else if (m11 > m22 && m11 > m33) {
      root[0] = 1 + m11 - m22 - m33;
      sqrtSlot(root);

      const s = 2 * (root[1] ?? 0);

      qw = (m32 - m23) / s;
      qx = 0.25 * s;
      qy = (m12 + m21) / s;
      qz = (m13 + m31) / s;
    } else if (m22 > m33) {
      root[0] = 1 + m22 - m11 - m33;
      sqrtSlot(root);

      const s = 2 * (root[1] ?? 0);

      qw = (m13 - m31) / s;
      qx = (m12 + m21) / s;
      qy = 0.25 * s;
      qz = (m23 + m32) / s;
    } else {
      root[0] = 1 + m33 - m11 - m22;
      sqrtSlot(root);

      const s = 2 * (root[1] ?? 0);

      qw = (m21 - m12) / s;
      qx = (m13 + m31) / s;
      qy = (m23 + m32) / s;
      qz = 0.25 * s;
    }
  }

  // `Matrix4.compose` with the scale set to one.
  const x2 = qx + qx;
  const y2 = qy + qy;
  const z2 = qz + qz;
  const xx = qx * x2;
  const xy = qx * y2;
  const xz = qx * z2;
  const yy = qy * y2;
  const yz = qy * z2;
  const zz = qz * z2;
  const wx = qw * x2;
  const wy = qw * y2;
  const wz = qw * z2;

  ve[0] = (1 - (yy + zz)) * 1;
  ve[1] = (xy + wz) * 1;
  ve[2] = (xz - wy) * 1;
  ve[3] = 0;
  ve[4] = (xy - wz) * 1;
  ve[5] = (1 - (xx + zz)) * 1;
  ve[6] = (yz + wx) * 1;
  ve[7] = 0;
  ve[8] = (xz + wy) * 1;
  ve[9] = (yz - wx) * 1;
  ve[10] = (1 - (xx + yy)) * 1;
  ve[11] = 0;
  ve[12] = te[12];
  ve[13] = te[13];
  ve[14] = te[14];
  ve[15] = 1;
  view.invert();

  return view;
};
