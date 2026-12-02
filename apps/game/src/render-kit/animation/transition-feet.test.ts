import { expect, test } from 'bun:test';
import { Bone, Matrix4, Vector3 } from 'three/webgpu';

import { transitionLegs } from './transition-feet.ts';

// spec: docs/specs/game/engine/animation.md#foot-ik
test('the ankle follows the chord between two clip targets and preserves the foot orientation', () => {
  const thigh = new Bone();
  const calf = new Bone();
  const foot = new Bone();
  thigh.name = 'Bip01 L Thigh';
  calf.name = 'Bip01 L Calf';
  foot.name = 'Bip01 L Foot';
  thigh.add(calf);
  calf.add(foot);
  calf.position.y = foot.position.y = -1;
  calf.updateMatrix();
  foot.updateMatrix();
  const leg = transitionLegs([thigh, calf, foot])[0];
  expect(leg).toBeDefined();
  if (!leg) return;
  thigh.rotation.z = -Math.PI / 3;
  thigh.updateMatrix();
  leg.capture();
  thigh.rotation.z = Math.PI / 3;
  thigh.updateMatrix();
  leg.incoming();
  thigh.rotation.z = 0;
  thigh.updateMatrix();
  leg.solve(0.5);
  const knee = new Matrix4().multiplyMatrices(thigh.matrix, calf.matrix);
  const ankle = knee.clone().multiply(foot.matrix);
  const position = new Vector3().setFromMatrixPosition(ankle);
  expect(position.distanceTo(new Vector3(0, -1, 0))).toBeLessThan(1e-8);
  expect(
    new Vector3().setFromMatrixPosition(knee).distanceTo(position)
  ).toBeCloseTo(1, 10);
  expect(ankle.elements[0]).toBeCloseTo(1, 10);
  expect(ankle.elements[5]).toBeCloseTo(1, 10);
});
