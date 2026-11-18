// The blend rule of `samplePose`: a blend thread post-multiplies its delta.
import { describe, expect, test } from 'bun:test';
import { Quaternion, Vector3 } from 'three/webgpu';

/** A pose state of one node at rest at `restRotation` and `restTranslation`, with one blend sequence that moves it by `delta`. */
const blendTranslationPose = async (
  restRotation: readonly number[],
  restTranslation: readonly number[],
  delta: readonly number[]
) => {
  const { createPoseState, samplePose, setBlendThreads } =
    await import('./thread-pose.ts');
  const empty = { nodes: new Int32Array(), times: [], values: [] };
  const pose = createPoseState({
    nodeCount: 1,
    restRotation: Float32Array.from(restRotation),
    restTranslation: Float32Array.from(restTranslation),
    sequences: [
      {
        blend: true,
        cyclic: false,
        duration: 1,
        name: 'blend',
        priority: 0,
        rotations: empty,
        translations: {
          nodes: Int32Array.of(0),
          times: [Float32Array.of(0)],
          values: [Float32Array.from(delta)]
        }
      }
    ]
  });

  setBlendThreads(pose, [{ cell: Float64Array.of(0), sequence: 0 }]);
  samplePose(pose);

  return pose;
};

// A blend thread post-multiplies its delta: `node * [R_b | p_b]`, so the delta's translation is turned by the node's
// rotation before it is added to the node's translation (`ts/tsAnimate.cc` blend handling, `docs/research/bot-animation.md`
// "Thread composition").
// spec: docs/specs/game/engine/animation.md#mechanics
// spec: docs/research/bot-animation.md#thread-composition-t-155
describe('a blend translation is turned by the node rotation', () => {
  test('about z, a delta along x moves the node along y', async () => {
    const half = Math.SQRT1_2;
    const pose = await blendTranslationPose(
      [0, 0, half, half],
      [0, 0, 0],
      [1, 0, 0]
    );

    expect(pose.translation[0]).toBeCloseTo(0);
    expect(pose.translation[1]).toBeCloseTo(1);
  });

  test('about x, a delta along y moves the node along z', async () => {
    const half = Math.SQRT1_2;
    const pose = await blendTranslationPose(
      [half, 0, 0, half],
      [0, 0, 0],
      [0, 1, 0]
    );

    expect(pose.translation[2]).toBeCloseTo(1);
  });

  test('about a general axis, every component matches Vector3.applyQuaternion, added to the rest translation', async () => {
    const rotation = new Quaternion().setFromAxisAngle(
      new Vector3(0.3, -0.5, 0.8).normalize(),
      1.1
    );
    const rest = new Vector3(0.6, 0.1, -0.25);
    const delta = new Vector3(0.2, -0.7, 0.4);
    const pose = await blendTranslationPose(
      rotation.toArray(),
      rest.toArray(),
      delta.toArray()
    );
    // The node's rotation as the pose stores it (float32), so the reference turns the delta by the same quaternion.
    const [x = 0, y = 0, z = 0, w = 1] = pose.rotation;
    const stored = new Quaternion(x, y, z, w);
    const expected = delta.clone().applyQuaternion(stored).add(rest);

    expect(pose.translation[0]).toBeCloseTo(expected.x, 6);
    expect(pose.translation[1]).toBeCloseTo(expected.y, 6);
    expect(pose.translation[2]).toBeCloseTo(expected.z, 6);
  });
});
