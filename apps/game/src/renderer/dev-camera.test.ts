// T-096: the Torque to three.js camera conversion, checked against the camera `work/t-087/camera.md` recorded for the
// port's own match view, the rotation the reference READMEs record, and the seam's gating.
import { expect, test } from 'bun:test';
import { PerspectiveCamera, Vector3 } from 'three';

import {
  applyDevCamera,
  applyMatchFarPlane,
  applyMatchFov,
  MATCH_HORIZONTAL_FOV,
  matchFarPlane,
  NO_SKY_FAR_PLANE,
  parseDevCamera,
  sceneFov,
  sceneToTorque,
  torqueToScene,
  verticalFov
} from './dev-camera.ts';

/** Asserts that two vectors agree to `digits` decimals. */
const near = (
  actual: readonly number[],
  expected: readonly number[],
  digits = 4
) => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, index) => {
    expect(value).toBeCloseTo(expected[index] ?? Number.NaN, digits);
  });
};

/** The parsed camera, failing the test on a refusal. */
const parsed = (text: string) => {
  const camera = parseDevCamera(text);

  if (camera instanceof Error) {
    throw camera;
  }

  return camera;
};

test('Torque axes map to scene axes as (x, z, -y) and back', () => {
  expect(torqueToScene([1, 2, 3])).toEqual([1, 3, -2]);
  expect(sceneToTorque(torqueToScene([-142.5, 7.25, 80]))).toEqual([
    -142.5, 7.25, 80
  ]);
});

test('the T-087 match camera of camera.md converts to its recorded scene position and aim', () => {
  // work/t-087/camera.md: scene position (33.6457, 88.4487, 313.2320), looking at holder + (0, 1, 0) =
  // scene (33.6457, 84.4487, 299.2320); Torque (33.65, -313.23, 88.45) looking at (33.65, -299.23, 84.45); FOV 55.
  const placed = parsed(
    '33.6457,-313.2320,88.4487;33.6457,-299.2320,84.4487;55'
  );
  const camera = new PerspectiveCamera(30, 16 / 9, 0.1, 6000);

  applyDevCamera(camera, placed);

  near(camera.position.toArray(), [33.6457, 88.4487, 313.232]);
  expect(camera.fov).toBe(55);
  const forward = camera.getWorldDirection(new Vector3());
  const aim = new Vector3(33.6457, 84.4487, 299.232)
    .sub(camera.position)
    .normalize();

  near(forward.toArray(), aim.toArray(), 6);
  // North (Torque +y) is scene -z, pitched down by atan(4 / 14), about 15.9 degrees ("about 15 degrees" in camera.md).
  expect(forward.y).toBeCloseTo(-Math.sin(Math.atan2(4, 14)), 6);
  expect(forward.z).toBeLessThan(0);
});

test('a Torque forward of +y, as in the T-093 reference, looks along scene -z with no pitch', () => {
  const camera = new PerspectiveCamera(55, 4 / 3, 0.1, 6000);

  applyDevCamera(
    camera,
    parsed('-139.7789,-265.7829,78.9222;-139.7789,-264.7829,78.9222;90h')
  );

  near(camera.getWorldDirection(new Vector3()).toArray(), [0, 0, -1], 6);
  near(camera.position.toArray(), [-139.7789, 78.9222, 265.7829]);
});

test('a Torque horizontal field of view becomes the vertical one at the viewport aspect', () => {
  expect(verticalFov(90, 4 / 3)).toBeCloseTo(73.7398, 4);
  expect(verticalFov(90, 1)).toBeCloseTo(90, 9);
  const placed = parsed('0,0,0;0,1,0;90h');

  expect(sceneFov(placed, 4 / 3)).toBeCloseTo(73.7398, 4);
  expect(sceneFov(parsed('0,0,0;0,1,0;55v'), 4 / 3)).toBe(55);
  expect(sceneFov(parsed('0,0,0;0,1,0;55'), 4 / 3)).toBe(55);

  const camera = new PerspectiveCamera(55, 4 / 3, 0.1, 6000);

  applyDevCamera(camera, placed);
  expect(camera.fov).toBeCloseTo(73.7398, 4);
  // The frozen camera follows a resize: a new aspect gives a new vertical angle for the same horizontal one.
  camera.aspect = 16 / 9;
  applyDevCamera(camera, placed);
  expect(camera.fov).toBeCloseTo(verticalFov(90, 16 / 9), 9);
});

test('the parameter parser refuses what is not x,y,z;tx,ty,tz;fov', () => {
  for (const bad of [
    '',
    '1,2,3',
    '1,2;4,5,6;55',
    '1,2,3;4,5,6',
    '1,2,3;4,5,6;0',
    '1,2,3;4,5,6;180',
    '1,2,3;4,5,6;55x',
    '1,2,3;1,2,3;55',
    'a,b,c;4,5,6;55'
  ]) {
    expect(parseDevCamera(bad)).toBeInstanceOf(Error);
  }
});

test('the seam lives only behind DEV and ?debug: one importer, which is itself dev-only', async () => {
  /** Reads a source file next to this test. */
  const read = (name: string) =>
    Bun.file(new URL(name, import.meta.url)).text();
  const engine = await read('./match-engine.ts');
  const game = await read('../shell/Game.tsx');

  expect(engine).toContain('import.meta.env.DEV && debugParams.performance');
  expect(engine).toMatch(
    /if \(debugPerformance\) \{\s*const requested = debugParams\.camera;/u
  );
  // The match is in every build (T-392, Q17): the dev camera stays out of production through `debugPerformance` above,
  // and the shell reaches the match's body only through its scene module.
  expect(game).not.toMatch(/import\.meta\.env\.DEV && url\.match !== null/u);
  expect(game).toMatch(/engine\.loadScene\(\s*'match',/u);
  expect(game).not.toContain("match-engine.ts')");
  expect(await read('../scenes/match/scene.ts')).toContain(
    "from '../../renderer/match-engine.ts'"
  );
  expect(game).not.toContain('dev-camera');
});

test('the match camera keeps the original 90 degrees horizontal at 4:3, 16:9 and 9:16 (T-131)', () => {
  const camera = new PerspectiveCamera(55, 16 / 9, 0.1, 6000);

  for (const aspect of [4 / 3, 16 / 9, 9 / 16]) {
    camera.aspect = aspect;
    applyMatchFov(camera);
    expect(camera.fov).toBeCloseTo(
      verticalFov(MATCH_HORIZONTAL_FOV, aspect),
      9
    );
    expect(
      2 *
        Math.atan(Math.tan((camera.fov * Math.PI) / 360) * aspect) *
        (180 / Math.PI)
    ).toBeCloseTo(90, 9);
  }

  camera.aspect = 4 / 3;
  applyMatchFov(camera);
  expect(camera.fov).toBeCloseTo(73.7398, 4);
});

test('the match far plane is the sky visible distance, 1000 without a sky, and clips past it (T-279)', () => {
  expect(matchFarPlane(500)).toBe(500);
  expect(matchFarPlane(undefined)).toBe(NO_SKY_FAR_PLANE);
  expect(NO_SKY_FAR_PLANE).toBe(1000);

  const camera = new PerspectiveCamera(55, 4 / 3, 0.1, 6000);
  applyMatchFov(camera);
  applyMatchFarPlane(camera, 500);
  expect(camera.far).toBe(500);

  // A point straight ahead (three.js looks down -z) is inside the clip volume up to 500 and outside past it.
  /** The clip-space z of a point `depth` ahead of the camera. */
  const clipZ = (depth: number) => {
    const point = new Vector3(0, 0, -depth).applyMatrix4(
      camera.projectionMatrix
    );
    return point.z;
  };

  expect(Math.abs(clipZ(499))).toBeLessThanOrEqual(1);
  expect(Math.abs(clipZ(501))).toBeGreaterThan(1);
});
