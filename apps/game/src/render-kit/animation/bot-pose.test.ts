// The bone mechanics of `bot-pose.ts` (T-383): the same matrices as `Matrix4.compose`, the bone taken over once, the
// pinned body position.
import { describe, expect, test } from 'bun:test';
import { Matrix4, Object3D, Quaternion, Vector3 } from 'three/webgpu';

import { adoptBone, holdBody, poseBoneMatrix, poseBones } from './bot-pose.ts';
import {
  BODY_POSITION,
  createPoseState,
  setBodySequence,
  transitionBodySequence
} from './thread-pose.ts';

const rotations: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 0, 1],
  new Quaternion()
    .setFromAxisAngle(new Vector3(0.3, -0.5, 0.8).normalize(), 1.1)
    .toArray(),
  [Math.SQRT1_2, 0, 0, Math.SQRT1_2]
];

describe('the bone matrix', () => {
  // spec: docs/specs/game/engine/animation.md#mechanics
  test('is the composition three.js makes of the same rotation, translation and scale', () => {
    for (const [index, rotation] of rotations.entries()) {
      const bone = new Object3D();
      const scale = new Vector3(1 + index * 0.5, 2, 0.75);

      bone.scale.copy(scale);
      poseBoneMatrix(
        bone,
        Float32Array.from([9, 9, 9, 9, ...rotation]),
        4,
        Float32Array.from([7, 7, 7, 1.5, -2, 0.25]),
        3
      );

      const stored = new Quaternion().fromArray(Float32Array.from(rotation));
      const expected = new Matrix4().compose(
        new Vector3(1.5, -2, 0.25),
        stored,
        scale
      );

      for (let at = 0; at < 16; at++) {
        expect(bone.matrix.elements[at]).toBeCloseTo(
          expected.elements[at] ?? 0,
          6
        );
      }

      expect(bone.matrixWorldNeedsUpdate).toBe(true);
    }
  });

  // spec: docs/specs/game/engine/animation.md#mechanics
  test('a taken-over bone reads and writes its translation through the matrix and stops auto-updating', () => {
    const bone = new Object3D();

    adoptBone(bone);
    expect(bone.matrixAutoUpdate).toBe(false);
    bone.position.x = 3;
    bone.position.z = -4;
    expect(bone.matrix.elements[12]).toBe(3);
    expect(bone.matrix.elements[14]).toBe(-4);
    bone.matrix.elements[13] = 8;
    expect(bone.position.y).toBe(8);
  });
});

/** A one-node pose state whose rest translation is `(1, 2, 3)`, on a sequence with no tracks. */
const restPose = () => {
  const empty = { nodes: new Int32Array(), times: [], values: [] };
  const pose = createPoseState({
    nodeCount: 1,
    restRotation: Float32Array.of(0, 0, 0, 1),
    restTranslation: Float32Array.of(1, 2, 3),
    sequences: [
      {
        blend: false,
        cyclic: false,
        duration: 1,
        name: 'idle',
        priority: 0,
        rotations: empty,
        translations: empty
      },
      {
        blend: false,
        cyclic: false,
        duration: 1,
        name: 'other',
        priority: 0,
        rotations: empty,
        translations: empty
      }
    ]
  });

  setBodySequence(pose, 0, Float64Array.of(0), 0);

  return pose;
};

describe('posing the bones', () => {
  // spec: docs/specs/game/engine/animation.md#mechanics
  test('writes the sampled pose to each present bone, taking it over on the first call only', () => {
    const pose = restPose();
    const bone = new Object3D();

    poseBones(pose, [bone, undefined], true);
    expect(bone.matrixAutoUpdate).toBe(false);
    expect(bone.matrix.elements[12]).toBeCloseTo(1);
    expect(bone.matrix.elements[13]).toBeCloseTo(2);
    expect(bone.matrix.elements[14]).toBeCloseTo(3);

    // A bone not taken over keeps its own flag: the second call does not adopt again.
    const other = new Object3D();

    poseBones(pose, [other], false);
    expect(other.matrixAutoUpdate).toBe(true);
    expect(other.matrix.elements[12]).toBeCloseTo(1);
  });

  // spec: docs/specs/game/engine/animation.md#mechanics
  test('holding the body sets its position and ends its transition', () => {
    const pose = restPose();
    const cells = new Float64Array(2);

    transitionBodySequence(pose, 1, Float64Array.of(0), 0);
    expect(pose.body.inTransition).toBe(true);
    cells[BODY_POSITION] = 0.75;
    holdBody(pose, cells);
    expect(pose.body.position).toBe(0.75);
    expect(pose.body.inTransition).toBe(false);
  });
});
