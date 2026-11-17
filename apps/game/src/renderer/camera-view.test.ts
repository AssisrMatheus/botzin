import { expect, test } from 'bun:test';
import { Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three/webgpu';

import { cameraViewInverse } from './camera-view.ts';

/** A small deterministic generator, so the cameras are the same on every run. */
const random = (seed: number) => {
  let state = seed;

  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;

    return state / 4_294_967_296;
  };
};

test('the view inverse equals three.js Camera.updateMatrixWorld bit for bit, scaled or not', () => {
  const next = random(7);
  const view = new Matrix4();
  const camera = new PerspectiveCamera(70, 4 / 3, 0.1, 500);
  let scaled = 0;

  for (let index = 0; index < 4000; index += 1) {
    camera.position.set(
      (next() - 0.5) * 900,
      next() * 120,
      (next() - 0.5) * 900
    );
    camera.quaternion.setFromAxisAngle(
      new Vector3(next() - 0.5, next() - 0.5, next() - 0.5).normalize(),
      next() * 6.2
    );
    camera.scale.set(1, 1, 1);

    if (index % 4 === 3) {
      camera.scale.set(0.5 + next(), 0.5 + next(), 0.5 + next());
    }

    camera.updateMatrixWorld();

    const expected = camera.matrixWorldInverse.clone();
    const world = camera.matrixWorld.clone();

    camera.matrixWorldInverse.identity();
    cameraViewInverse(camera, view);

    for (let element = 0; element < 16; element += 1) {
      expect(
        Object.is(view.elements[element], expected.elements[element])
      ).toBe(true);
      expect(
        Object.is(camera.matrixWorld.elements[element], world.elements[element])
      ).toBe(true);
    }

    const unit = new Quaternion().setFromRotationMatrix(world);

    if (Math.abs(unit.length() - 1) < 1e-9) {
      scaled += 1;
    }
  }

  expect(scaled).toBeGreaterThan(0);
});
