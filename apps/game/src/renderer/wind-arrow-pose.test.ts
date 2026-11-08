import { describe, expect, test } from 'bun:test';
import { PerspectiveCamera } from 'three/webgpu';

import {
  type Axes,
  createAxes,
  createHudCamera,
  createWindArrowPose,
  eulerAxes,
  hudCamera,
  INITIAL_WIND_DIRECTION,
  orientFromDir,
  poseWindArrow,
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
