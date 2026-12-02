import type { Object3D } from 'three/webgpu';

import { Matrix4, Quaternion, Vector3 } from 'three/webgpu';

import {
  IK_ANKLE,
  IK_CELLS,
  IK_HIP,
  IK_KNEE,
  IK_OUT_ANKLE,
  IK_OUT_KNEE,
  IK_POLE,
  IK_TARGET,
  IK_WEIGHT,
  solveTwoBone
} from './foot-ik.ts';

/** Tracks a clip's ankle in the thigh parent's frame, independently of the interpolated bone rotations. */
// spec: docs/specs/game/engine/animation.md#foot-ik
const createLeg = (thigh: Object3D, calf: Object3D, foot: Object3D) => {
  const from = new Vector3();
  const target = new Vector3();
  const kneeMatrix = new Matrix4();
  const ankleMatrix = new Matrix4();
  const relative = new Matrix4();
  const turn = new Quaternion();
  const rotate = new Matrix4();
  const hip = new Vector3();
  const knee = new Vector3();
  const ankle = new Vector3();
  const solvedKnee = new Vector3();
  const solvedAnkle = new Vector3();
  const oldDirection = new Vector3();
  const newDirection = new Vector3();
  const io = new Float64Array(IK_CELLS);
  io[IK_WEIGHT] = 1;

  /** Reads an endpoint from the currently sampled clip. */
  const endpoint = (out: Vector3) => {
    kneeMatrix.multiplyMatrices(thigh.matrix, calf.matrix);
    ankleMatrix.multiplyMatrices(kneeMatrix, foot.matrix);
    out.setFromMatrixPosition(ankleMatrix);
  };

  /** Rotates the basis about its joint, retaining the joint's translation. */
  const aim = (
    matrix: Matrix4,
    joint: Vector3,
    end: Vector3,
    wanted: Vector3
  ) => {
    oldDirection.subVectors(end, joint).normalize();
    newDirection.subVectors(wanted, joint).normalize();
    turn.setFromUnitVectors(oldDirection, newDirection);
    matrix
      .premultiply(rotate.makeRotationFromQuaternion(turn))
      .setPosition(joint);
  };

  /** Re-solves the interpolated chain while preserving the foot's sampled orientation. */
  const solve = (progress: number) => {
    target.lerpVectors(from, target, progress);
    endpoint(ankle);
    if (target.distanceToSquared(ankle) < 1e-12) return;
    hip.setFromMatrixPosition(thigh.matrix);
    knee.setFromMatrixPosition(kneeMatrix);
    hip.toArray(io, IK_HIP);
    knee.toArray(io, IK_KNEE);
    ankle.toArray(io, IK_ANKLE);
    target.toArray(io, IK_TARGET);
    // Supply a perpendicular pole when the authored leg is perfectly straight.
    oldDirection.subVectors(target, hip).normalize();
    newDirection.set(
      Math.abs(oldDirection.x) < 0.8 ? 1 : 0,
      Math.abs(oldDirection.x) < 0.8 ? 0 : 1,
      0
    );
    newDirection.cross(oldDirection).toArray(io, IK_POLE);
    solveTwoBone(io);
    solvedKnee.fromArray(io, IK_OUT_KNEE);
    solvedAnkle.fromArray(io, IK_OUT_ANKLE);
    aim(thigh.matrix, hip, knee, solvedKnee);
    // Rotate the calf's original basis to the solved direction before expressing it under the new thigh.
    ankle.sub(knee).add(solvedKnee);
    aim(kneeMatrix, solvedKnee, ankle, solvedAnkle);
    calf.matrix.multiplyMatrices(
      relative.copy(thigh.matrix).invert(),
      kneeMatrix
    );
    foot.matrix.multiplyMatrices(
      relative.copy(kneeMatrix).invert(),
      ankleMatrix.setPosition(solvedAnkle)
    );
    thigh.matrixWorldNeedsUpdate = true;
    calf.matrixWorldNeedsUpdate = true;
    foot.matrixWorldNeedsUpdate = true;
  };

  return {
    /** Freezes the outgoing ankle, including an interrupted solve. */
    capture: () => {
      endpoint(from);
    },
    /** Records the new clip at the current playback phase. */
    incoming: () => {
      endpoint(target);
    },
    solve
  };
};

/** Finds the two directly connected Bip01 leg chains in the posed nodes. Rigs without them keep their authored pose. */
export const transitionLegs = (bones: readonly (Object3D | undefined)[]) => {
  const legs: ReturnType<typeof createLeg>[] = [];
  for (const foot of bones) {
    const calf = foot?.parent;
    const thigh = calf?.parent;
    if (
      foot &&
      calf &&
      thigh &&
      /[LR][ _]Foot$/iu.test(foot.name) &&
      /[LR][ _]Calf$/iu.test(calf.name) &&
      /[LR][ _]Thigh$/iu.test(thigh.name) &&
      bones.includes(calf) &&
      bones.includes(thigh)
    ) {
      legs.push(createLeg(thigh, calf, foot));
    }
  }
  return legs;
};
