// `Object3D.lookAt` for a camera with no parent, written on numbers: three's call (`Object3D.js:694`, `Matrix4.lookAt`,
// `Quaternion.setFromRotationMatrix`) boxes doubles in the running match (T-340), and the match calls it every frame. The
// arithmetic is three r186's, operation for operation, so the quaternion is bit-identical (`camera-look.test.ts`).
import type { Camera, Vector3Like } from 'three/webgpu';

/**
 * Points `camera` at `target` the way `camera.lookAt(target)` does, for a camera without a parent (a parented camera takes
 * three's own path). The camera's world position is its `position` (no parent), its `up` is the up of the look matrix.
 */
export const lookCameraAt = (camera: Camera, target: Vector3Like) => {
  if (camera.parent !== null) {
    camera.lookAt(target.x, target.y, target.z);

    return;
  }

  camera.updateWorldMatrix(true, false);

  const { position, up } = camera;
  // `_z.subVectors(eye, target)`, then `normalize` (`divideScalar(length || 1)` is a multiply by the reciprocal).
  let zx = position.x - target.x;
  let zy = position.y - target.y;
  let zz = position.z - target.z;

  if (zx * zx + zy * zy + zz * zz === 0) {
    zz = 1;
  }

  const zLength = Math.sqrt(zx * zx + zy * zy + zz * zz) || 1;
  const zScale = 1 / zLength;

  zx *= zScale;
  zy *= zScale;
  zz *= zScale;

  // `_x.crossVectors(up, _z)`.
  let xx = up.y * zz - up.z * zy;
  let xy = up.z * zx - up.x * zz;
  let xz = up.x * zy - up.y * zx;

  if (xx * xx + xy * xy + xz * xz === 0) {
    // `up` and `z` are parallel.
    if (Math.abs(up.z) === 1) {
      zx += 0.0001;
    } else {
      zz += 0.0001;
    }

    const parallelScale = 1 / (Math.sqrt(zx * zx + zy * zy + zz * zz) || 1);

    zx *= parallelScale;
    zy *= parallelScale;
    zz *= parallelScale;
    xx = up.y * zz - up.z * zy;
    xy = up.z * zx - up.x * zz;
    xz = up.x * zy - up.y * zx;
  }

  const xScale = 1 / (Math.sqrt(xx * xx + xy * xy + xz * xz) || 1);

  xx *= xScale;
  xy *= xScale;
  xz *= xScale;

  // `_y.crossVectors(_z, _x)`.
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  // The matrix columns are x, y, z: `m11 = x.x`, `m12 = y.x`, `m13 = z.x`, `m21 = x.y`, ...
  const m11 = xx;
  const m12 = yx;
  const m13 = zx;
  const m21 = xy;
  const m22 = yy;
  const m23 = zy;
  const m31 = xz;
  const m32 = yz;
  const m33 = zz;
  const trace = m11 + m22 + m33;
  const { quaternion } = camera;
  let w = 0;
  let qx = 0;
  let qy = 0;
  let qz = 0;

  // `Quaternion.setFromRotationMatrix`.
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);

    w = 0.25 / s;
    qx = (m32 - m23) * s;
    qy = (m13 - m31) * s;
    qz = (m21 - m12) * s;
  } else if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);

    w = (m32 - m23) / s;
    qx = 0.25 * s;
    qy = (m12 + m21) / s;
    qz = (m13 + m31) / s;
  } else if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);

    w = (m13 - m31) / s;
    qx = (m12 + m21) / s;
    qy = 0.25 * s;
    qz = (m23 + m32) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22);

    w = (m21 - m12) / s;
    qx = (m13 + m31) / s;
    qy = (m23 + m32) / s;
    qz = 0.25 * s;
  }

  // Field setters: `set(x, y, z, w)` would box its four doubles. Each setter runs the change callback; the last call sees the
  // whole quaternion, so the camera's `rotation` ends as it does after three's single call.
  quaternion.x = qx;
  quaternion.y = qy;
  quaternion.z = qz;
  quaternion.w = w;
};
