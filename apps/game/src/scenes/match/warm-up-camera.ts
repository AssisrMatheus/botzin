// The warm-up stage's camera (T-503): the match camera pointed at the stage's row, and the function that puts its pose back.
import type { Vec3 } from '@botzin/snapshot/types';
import type { PerspectiveCamera } from 'three/webgpu';

import { Quaternion, Vector3 } from 'three/webgpu';

import { toScene } from '../../render-kit/interpolation.ts';

/** How far above the row's centre the camera sits, in metres. */
const EYE_HEIGHT = 1.5;
/** The distance added to what the row's width needs, in metres. */
const MARGIN = 6;

/**
 * Points `camera` at the row's centre (Torque units) from the side the bots face (their fronts), far enough for `width` to fit, and returns
 * the function that restores the position and rotation it had. The lens is not touched.
 */
// spec: docs/specs/game/engine/shader-warm-up.md#the-stage
export const frameStage = (
  camera: PerspectiveCamera,
  center: Vec3,
  width: number
) => {
  const position = new Vector3().copy(camera.position);
  const rotation = new Quaternion().copy(camera.quaternion);
  const [x, y, z] = toScene(center);
  const half = Math.tan((camera.fov * Math.PI) / 360) * camera.aspect;
  const distance = width / 2 / Math.max(half, 0.1) + MARGIN;

  camera.position.set(x, y + EYE_HEIGHT, z - distance);
  camera.lookAt(x, y, z);
  camera.updateMatrixWorld(true);

  return () => {
    camera.position.copy(position);
    camera.quaternion.copy(rotation);
    camera.updateMatrixWorld(true);
  };
};
