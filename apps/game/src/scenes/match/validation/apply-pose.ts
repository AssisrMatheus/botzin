// Placing a feature scene's camera at a named pose (T-452), in its own module so a feature (`features/liquids.ts`) and the
// feature stage (`feature.ts`) both use it without the stage's registry importing the feature back (T-450 wave-B fix:
// the `import/no-cycle` between them).
// spec: docs/specs/game/scenes/validation.md#feature-scenes
import type { PerspectiveCamera } from 'three/webgpu';

import type { FeaturePose } from './poses.ts';

import { cameraTaste } from '../../../renderer/camera-taste.ts';
import { torqueToScene, verticalFov } from '../../../renderer/dev-camera.ts';

/** Places `camera` at a pose: Torque axes to the scene's, the player's horizontal FOV (the original's 90 by default) at the camera's aspect. */
// spec: docs/specs/game/scenes/validation.md#feature-scenes
export const applyPose = (camera: PerspectiveCamera, pose: FeaturePose) => {
  const [x, y, z] = torqueToScene(pose.eye);
  const [tx, ty, tz] = torqueToScene(pose.target);

  camera.position.set(x, y, z);
  camera.lookAt(tx, ty, tz);
  // spec: docs/modern-rendering/lens-effects.md#camera-fov-and-camera-shake
  camera.fov = verticalFov(cameraTaste.horizontalFov, camera.aspect);
  camera.updateProjectionMatrix();
};
