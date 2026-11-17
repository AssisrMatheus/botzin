// T-340: `lookCameraAt` leaves the camera exactly as `camera.lookAt(target)` does, in the bits of the quaternion and the euler.
import { expect, test } from 'bun:test';
import { PerspectiveCamera, Vector3 } from 'three/webgpu';

import { lookCameraAt } from './camera-look.ts';

/** A small deterministic generator, so the cases repeat. */
const generator = (seed: number) => {
  let state = seed;

  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;

    return state / 2 ** 32;
  };
};

test('lookCameraAt equals camera.lookAt bit for bit over random poses, the degenerate ones included', () => {
  const next = generator(340);
  const mine = new PerspectiveCamera();
  const theirs = new PerspectiveCamera();
  const target = new Vector3();
  let checked = 0;

  for (let index = 0; index < 4000; index += 1) {
    const scale = index % 3 === 0 ? 1000 : 10;

    for (const camera of [mine, theirs]) {
      camera.up.set(0, 1, 0);
    }

    const px = (next() - 0.5) * scale;
    const py = (next() - 0.5) * scale;
    const pz = (next() - 0.5) * scale;

    mine.position.set(px, py, pz);
    theirs.position.set(px, py, pz);

    // Cases: random, straight up and down (parallel to `up`), and the target on the eye.
    const kind = index % 7;

    target.set(
      kind === 5 ? px : px + (next() - 0.5) * scale,
      kind === 4 ? py + 5 : kind === 5 ? py : py + (next() - 0.5) * scale,
      kind === 5 ? pz : kind === 4 ? pz : pz + (next() - 0.5) * scale
    );

    if (kind === 6) {
      // The other branches of the matrix to quaternion step.
      mine.up.set(next() - 0.5, next() - 0.5, next() - 0.5);
      theirs.up.copy(mine.up);
    }

    lookCameraAt(mine, target);
    theirs.lookAt(target);

    for (const key of ['x', 'y', 'z', 'w'] as const) {
      expect(Object.is(mine.quaternion[key], theirs.quaternion[key])).toBe(
        true
      );
    }

    for (const key of ['x', 'y', 'z'] as const) {
      expect(Object.is(mine.rotation[key], theirs.rotation[key])).toBe(true);
    }

    checked += 1;
  }

  expect(checked).toBe(4000);
});
