// The mechanics that put a pose state's result on a bot's bones (T-155, T-329, T-383): taking over a bone's transform,
// composing a bone's local matrix from the sampled rotation and translation, and holding the body thread at a pinned
// position. Which sequence each thread plays is the scene driver's choice (`animation.md`, "Drivers decide what
// plays"); this file holds none of it and imports nothing from a scene.
import type { Object3D } from 'three/webgpu';

import type { PoseState } from './thread-pose.ts';

import { BODY_PROGRESS, samplePose, setBodyStateCells } from './thread-pose.ts';

/**
 * Takes over a bone's local transform: from now on {@link poseBoneMatrix} writes its `matrix` and the bone's
 * `matrixAutoUpdate` is off, so the world matrix is built from that matrix. `position.x/y/z` read the matrix's translation
 * (the shadow follows the pelvis, `scenes/match/driver.ts` `shadowNodeOffset`), and `quaternion` and `rotation` are no longer kept:
 * their setters run the bone's change callbacks (an Euler solve), and a three.js vector or quaternion stores each component
 * in a field, which the browser boxes per store when the field has gone generic (T-329: the 1.9 KB per frame of `pose`).
 */
// spec: docs/specs/game/engine/animation.md#mechanics
export const adoptBone = (bone: Object3D) => {
  const te = bone.matrix.elements;

  bone.matrixAutoUpdate = false;
  for (const [axis, at] of [
    ['x', 12],
    ['y', 13],
    ['z', 14]
  ] as const) {
    Object.defineProperty(bone.position, axis, {
      configurable: true,
      enumerable: true,
      /** Reads the translation from the matrix. */
      get: () => te[at],
      /** Writes the translation to the matrix. */
      set: (value: number) => {
        te[at] = value;
      }
    });
  }
};

/**
 * Writes a bone's local matrix from a rotation (four floats `x, y, z, w` at `rotationAt`) and a translation (three floats at
 * `translationAt`): the arithmetic of `Matrix4.compose` (`three/src/math/Matrix4.js`), through the matrix's elements only.
 */
// spec: docs/specs/game/engine/animation.md#mechanics
export const poseBoneMatrix = (
  bone: Object3D,
  rotation: Float32Array,
  rotationAt: number,
  translation: Float32Array,
  translationAt: number
) => {
  const x = rotation[rotationAt] ?? 0;
  const y = rotation[rotationAt + 1] ?? 0;
  const z = rotation[rotationAt + 2] ?? 0;
  const w = rotation[rotationAt + 3] ?? 1;
  const { scale } = bone;
  const te = bone.matrix.elements;
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;

  te[0] = (1 - (yy + zz)) * scale.x;
  te[1] = (xy + wz) * scale.x;
  te[2] = (xz - wy) * scale.x;
  te[3] = 0;
  te[4] = (xy - wz) * scale.y;
  te[5] = (1 - (xx + zz)) * scale.y;
  te[6] = (yz + wx) * scale.y;
  te[7] = 0;
  te[8] = (xz + wy) * scale.z;
  te[9] = (yz - wx) * scale.z;
  te[10] = (1 - (xx + yy)) * scale.z;
  te[11] = 0;
  te[12] = translation[translationAt] ?? 0;
  te[13] = translation[translationAt + 1] ?? 0;
  te[14] = translation[translationAt + 2] ?? 0;
  te[15] = 1;
  bone.matrixWorldNeedsUpdate = true;
};

/**
 * Samples the pose state and writes every bone's local matrix from it (the engine's `animateNodes`, then the node
 * transforms). `adopt` takes the bones over first, which is done once per bot (the first pose).
 */
// spec: docs/specs/game/engine/animation.md#mechanics
export const poseBones = (
  pose: PoseState,
  bones: readonly (Object3D | undefined)[],
  adopt: boolean
) => {
  samplePose(pose);

  for (let node = 0; node < bones.length; node++) {
    const bone = bones[node];

    if (bone !== undefined) {
      if (adopt) {
        adoptBone(bone);
      }

      poseBoneMatrix(bone, pose.rotation, node * 4, pose.translation, node * 3);
    }
  }
};

/**
 * Holds the action thread at the position the caller wrote into `cells[BODY_POSITION]` (0 to 1 of its sequence), with its
 * transition finished: the dev pose's pin. The position travels in the caller's pair, so no double is boxed for the call
 * (T-329).
 */
// spec: docs/specs/game/engine/animation.md#mechanics
export const holdBody = (pose: PoseState, cells: Float64Array) => {
  cells[BODY_PROGRESS] = 1;
  setBodyStateCells(pose, cells, false);
};
