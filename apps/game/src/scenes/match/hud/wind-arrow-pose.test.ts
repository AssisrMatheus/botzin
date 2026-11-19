import { describe, expect, test } from 'bun:test';
import { Group, Matrix4, PerspectiveCamera, Vector3 } from 'three/webgpu';

import {
  type Axes,
  createArrowPoseState,
  createAxes,
  createHudCamera,
  createWindArrowPose,
  eulerAxes,
  hudCamera,
  INITIAL_WIND_DIRECTION,
  orientFromDir,
  poseArrowIfMoved,
  poseWindArrow,
  setBasis,
  setHudCameraBasis,
  torqueAxesOfCamera,
  type Vec3
} from './wind-arrow-pose.ts';

/** The control camera of a player looking along bearing `yaw` (clockwise from +Y) and `pitch` below the horizon. */
const cameraAxes = (yaw: number, pitch = 0) =>
  eulerAxes(pitch, yaw, createAxes());

/** The direction the arrow points in the camera frame, for a horizontal wind of the given bearing. */
const direction = (cameraYaw: number, windBearing: number, pitch = 0) => {
  const pose = createWindArrowPose();
  const wind: Vec3 = [Math.sin(windBearing) * 3, Math.cos(windBearing) * 3, 0];

  poseWindArrow(cameraAxes(cameraYaw, pitch), wind, pose);

  return pose;
};

/** Checks each listed component of `actual` against `expected` to six decimals. */
const near = (actual: readonly number[], expected: readonly number[]) => {
  for (const [index, value] of expected.entries()) {
    expect(actual[index]).toBeCloseTo(value, 6);
  }
};

describe('the wind arrow follows the camera (T-157)', () => {
  test('wind straight ahead points the arrow up the view, wind from the right to the right', () => {
    near(direction(0, 0).direction, [0, 1, 0]);
    // Camera facing east (+X); wind blowing north (+Y) is on its left: `j = (x . w, y . w)` = (-1, 0).
    near(direction(Math.PI / 2, 0).direction, [-1, 0, 0]);
    // Camera facing north, wind blowing east: to the right.
    near(direction(0, Math.PI / 2).direction, [1, 0, 0]);
    // Camera facing south, wind blowing north: straight back, the arrow points down the view.
    near(direction(Math.PI, 0).direction, [0, -1, 0]);
  });

  test('the arrow bearing is the wind bearing minus the camera bearing, for any heading (level camera)', () => {
    for (const cameraYaw of [-2.4, -0.7, 0, 0.3, 1.1, 2.9]) {
      for (const windBearing of [-3, -1.2, 0, 0.5, 2, 3.1]) {
        const { direction: j } = direction(cameraYaw, windBearing);
        const relative = windBearing - cameraYaw;

        near(j, [Math.sin(relative), Math.cos(relative), 0]);
      }
    }
  });

  test('a camera tilted down shortens the forward part of the wind: (right . w, cos(pitch) forward . w), normalised', () => {
    const pitch = 0.6;
    const pose = createWindArrowPose();

    // North-east wind, camera facing north: right . w = 2, forward . w = 2 cos(pitch).
    poseWindArrow(cameraAxes(0, pitch), [2, 2, 0], pose);

    const length = Math.hypot(2, 2 * Math.cos(pitch));

    near(pose.direction, [2 / length, (2 * Math.cos(pitch)) / length, 0]);
  });

  test('the matrix is createOrientFromDir: i = j x z normalised, j = direction, k = up', () => {
    const axes = createAxes();

    orientFromDir([0.6, 0.8, 0], axes);
    near(axes.x, [0.8, -0.6, 0]);
    near(axes.y, [0.6, 0.8, 0]);
    near(axes.z, [0, 0, 1]);
    // Straight up: j x z is zero, so i falls back to (0, -1, 0) and k = i x j = (-1, 0, 0) (stock mathUtils.cc:26).
    orientFromDir([0, 0, 1], axes);
    near(axes.x, [0, -1, 0]);
    near(axes.z, [-1, 0, 0]);
  });

  test('a wind shorter than 0.01 keeps the last long wind; before any, the arrow points along +Y', () => {
    const pose = createWindArrowPose();
    const camera = cameraAxes(0);

    expect(pose.remembered).toEqual([...INITIAL_WIND_DIRECTION]);
    poseWindArrow(camera, [0, 0, 0], pose);
    near(pose.direction, [0, 1, 0]);
    poseWindArrow(camera, [4, 0, 0], pose);
    near(pose.direction, [1, 0, 0]);
    poseWindArrow(camera, [0.005, 0.005, 0], pose);
    near(pose.direction, [1, 0, 0]);
    // Exactly 0.01 long counts (`len >= 0.01`).
    poseWindArrow(camera, [0, 0.01, 0], pose);
    near(pose.direction, [0, 1, 0]);
  });

  test('a wind with no part in the camera plane normalises to (0, 0, 1) as m_point3F_normalize does', () => {
    const pose = createWindArrowPose();
    // A camera looking straight down: its X is east, its Y is down (-Z), its Z is north. Wind north is its up axis only.
    const looking: Axes = {
      x: [1, 0, 0],
      y: [0, 0, -1],
      z: [0, 1, 0]
    };

    poseWindArrow(looking, [0, 3, 0], pose);
    expect([...pose.direction]).toEqual([0, 0, 1]);
    near(pose.axes.x, [0, -1, 0]);
    near(pose.axes.z, [-1, 0, 0]);
  });

  test('the three.js camera maps to the Torque columns of the same view', () => {
    for (const [yaw, pitch] of [
      [0, 0],
      [0.9, 0],
      [-2.2, 0.4],
      [3, -0.3]
    ] as const) {
      const camera = new PerspectiveCamera();
      // Torque forward (sin yaw cos pitch, cos yaw cos pitch, -sin pitch) is three (x, z, -y).
      const forward: Vec3 = [
        Math.sin(yaw) * Math.cos(pitch),
        Math.cos(yaw) * Math.cos(pitch),
        -Math.sin(pitch)
      ];

      camera.position.set(1, 2, 3);
      camera.up.set(0, 1, 0);
      camera.lookAt(1 + forward[0], 2 + forward[2], 3 - forward[1]);
      camera.updateMatrixWorld(true);

      const expected = cameraAxes(yaw, pitch);
      const actual = torqueAxesOfCamera(
        camera.matrixWorld.elements,
        createAxes()
      );

      near(actual.x, expected.x);
      near(actual.y, expected.y);
      near(actual.z, expected.z);
    }
  });
});

describe('the arrow view (processCameraQuery, bin:0x4e8dd0)', () => {
  test('cameraRot "0.76 0 0" and cameraDist 0.23 put the eye behind and above the origin, looking down at it', () => {
    const view = hudCamera(0.76, 0, 0.23, createHudCamera());
    const cos = Math.cos(0.76);
    const sin = Math.sin(0.76);

    near(view.axes.x, [1, 0, 0]);
    near(view.axes.y, [0, cos, -sin]);
    near(view.axes.z, [0, sin, cos]);
    near(view.position, [0, -0.23 * cos, 0.23 * sin]);
    // The eye looks along its Y column at the origin: position + 0.23 * Y = 0.
    near(
      view.position.map(
        (value, index) => value + 0.23 * (view.axes.y[index] ?? 0)
      ),
      [0, 0, 0]
    );
  });

  test('the Z rotation turns the view about the up axis; the product is Rz * Rx', () => {
    const view = hudCamera(0, Math.PI / 2, 1, createHudCamera());

    near(view.axes.x, [0, -1, 0]);
    near(view.axes.y, [1, 0, 0]);
    near(view.position, [-1, 0, 0]);
  });
});

/** `toScene` of `wind-arrow.ts`: Torque `(x, y, z)` to the scene's `(x, z, -y)`. */
const toScene = (v: Vec3) => new Vector3(v[0], v[2], -v[1]);

describe('the arrow basis (T-400)', () => {
  test('setBasis writes the elements Matrix4.makeBasis gives for the columns S i, S k, -S j', () => {
    for (const [yaw, pitch, windBearing] of [
      [0, 0, 0],
      [0.7, 0.3, 1.9],
      [-2.2, 0.4, -0.5],
      [3, -0.3, 2.2]
    ] as const) {
      const pose = createWindArrowPose();

      poseWindArrow(
        cameraAxes(yaw, pitch),
        [Math.sin(windBearing) * 3, Math.cos(windBearing) * 3, 0.4],
        pose
      );

      const { x, y, z } = pose.axes;
      const expected = new Matrix4().makeBasis(
        toScene(x),
        toScene(z),
        toScene(y).negate()
      );
      const actual = setBasis(new Matrix4(), x, y, z);

      expect(Array.from(actual.elements)).toEqual(
        Array.from(expected.elements)
      );
    }
  });

  test('setBasis keeps the zero entries of a plain axis and the sign of the negated column', () => {
    const matrix = setBasis(new Matrix4(), [1, 0, 0], [0, 1, 0], [0, 0, 1]);

    expect(Array.from(matrix.elements)).toEqual([
      1, 0, -0, 0, 0, 1, -0, 0, -0, -0, 1, 0, 0, 0, 0, 1
    ]);
  });
});

describe('the pose is bit-for-bit the reference rule (T-400)', () => {
  /** The rule written plainly with `Math.sqrt`: wind in the camera frame, Z zeroed, normalised, `createOrientFromDir`. */
  const reference = (camera: Axes, wind: Vec3): Axes => {
    let vx =
      camera.x[0] * wind[0] + camera.x[1] * wind[1] + camera.x[2] * wind[2];
    let vy =
      camera.y[0] * wind[0] + camera.y[1] * wind[1] + camera.y[2] * wind[2];
    let vz = 0;
    const squared = vx * vx + vy * vy;

    if (squared === 0) {
      vx = 0;
      vy = 0;
      vz = 1;
    } else {
      const factor = 1 / Math.sqrt(squared);

      vx *= factor;
      vy *= factor;
    }

    let ix = vy;
    let iy = -vx;
    let length = Math.sqrt(ix * ix + iy * iy);

    if (length === 0) {
      ix = 0;
      iy = -1;
      length = 1;
    }

    ix /= length;
    iy /= length;

    return {
      x: [ix, iy, 0],
      y: [vx, vy, vz],
      z: [iy * vz - 0 * vy, 0 * vx - ix * vz, ix * vy - iy * vx]
    };
  };

  test('poseWindArrow and orientFromDir give the same doubles as Math.sqrt would, and an unusable wind keeps the last one', () => {
    for (const yaw of [-2.9, -1, 0, 0.4, 2.2, 3.1]) {
      for (const pitch of [0, 0.35]) {
        for (const wind of [
          [3, 0, 0],
          [-1.5, 2.25, 0.5],
          [0.07, -0.03, 0],
          [0, 0, 4],
          [0, 0, 0]
        ] as const) {
          const pose = createWindArrowPose();
          const camera = cameraAxes(yaw, pitch);
          const used = wind[0] ** 2 + wind[1] ** 2 + wind[2] ** 2 >= 1e-4;
          const expected = reference(
            camera,
            used ? wind : INITIAL_WIND_DIRECTION
          );

          poseWindArrow(camera, wind, pose);
          expect(pose.axes).toEqual(expected);
        }
      }
    }
  });
});

describe('the arrow is re-posed only when its matrix changes (T-400)', () => {
  /** A fresh arrow, as `createWindArrow` builds it. */
  const arrow = () => {
    const orient = new Group();

    orient.matrixAutoUpdate = false;

    return {
      control: createAxes(),
      orient,
      pose: createWindArrowPose(),
      state: createArrowPoseState(new Matrix4())
    };
  };

  /** A camera world matrix looking along bearing `yaw`: three's X right, Y up, Z back. */
  const camera = (yaw: number) => new Matrix4().makeRotationY(-yaw).elements;

  /** One frame for `a`. */
  const step = (
    a: ReturnType<typeof arrow>,
    elements: Matrix4['elements'],
    wind: Vec3
  ) => poseArrowIfMoved(elements, wind, a.control, a.pose, a.state, a.orient);

  test('the first call poses; the same inputs do not', () => {
    const a = arrow();
    const elements = camera(0.4);

    expect(step(a, elements, [3, 1, 0])).toBe(true);
    expect(step(a, elements, [3, 1, 0])).toBe(false);
    expect(step(a, elements, [3, 1, 0])).toBe(false);
  });

  test("the first call poses even when the matrix equals the arrow's own", () => {
    // The wind along the camera's forward axis gives the identity-like basis only after the pose; check the flag alone.
    const a = arrow();

    step(a, camera(0), [0, 3, 0]);
    expect(a.state.posed).toBe(true);
  });

  test('a wind or a camera change poses again', () => {
    const a = arrow();

    step(a, camera(0.4), [3, 1, 0]);
    expect(step(a, camera(0.4), [1, 3, 0])).toBe(true);
    expect(step(a, camera(0.9), [1, 3, 0])).toBe(true);
    expect(step(a, camera(0.9), [1, 3, 0])).toBe(false);
  });

  test('the arrow takes setBasis of the pose, and its world matrix follows', () => {
    const a = arrow();

    step(a, camera(0.7), [2, -1, 0.5]);

    const want = setBasis(
      new Matrix4(),
      a.pose.axes.x,
      a.pose.axes.y,
      a.pose.axes.z
    );

    expect([...a.orient.matrix.elements]).toEqual([...want.elements]);
    expect([...a.orient.matrixWorld.elements]).toEqual([...want.elements]);
    expect([...a.state.next.elements]).toEqual([...want.elements]);
  });

  test('the camera rotation reaches the pose', () => {
    const a = arrow();
    const b = arrow();

    step(a, camera(0), [3, 1, 0]);
    step(b, camera(1), [3, 1, 0]);
    expect(b.pose.direction).not.toEqual(a.pose.direction);
  });

  test('a change that leaves element 0 alone still poses', () => {
    // Wind (1,1) then (-1,1): i = (jy, -jx) / |.| keeps its x (e[0]) while j changes sign in x.
    const a = arrow();
    const identity = new Matrix4().elements;

    step(a, identity, [1, 1, 0]);

    const before = a.orient.matrix.elements[0];

    expect(step(a, identity, [-1, 1, 0])).toBe(true);
    expect(a.orient.matrix.elements[0]).toBe(before);
    expect(step(a, identity, [-1, 1, 0])).toBe(false);
  });

  test('a change in the last element compared still poses (all 16 are read)', () => {
    const a = arrow();
    const elements = camera(0.3);

    step(a, elements, [3, 1, 0]);
    a.orient.matrix.elements[15] = 7;
    expect(step(a, elements, [3, 1, 0])).toBe(true);
    expect(a.orient.matrix.elements[15]).toBe(1);
  });
});

describe('the HUD camera basis', () => {
  test('maps the HUD camera axes i, j, k to columns S i, S k, -S j', () => {
    const view = createHudCamera();

    hudCamera(0.5, 0.8, 3, view);

    const matrix = setHudCameraBasis(new Matrix4(), view);
    const e = matrix.elements;
    const { x, y, z } = view.axes;

    expect([e[0], e[1], e[2]]).toEqual([x[0], x[2], -x[1]]);
    expect([e[4], e[5], e[6]]).toEqual([z[0], z[2], -z[1]]);
    expect([e[8], e[9], e[10]]).toEqual([-y[0], -y[2], y[1]]);
  });
});
