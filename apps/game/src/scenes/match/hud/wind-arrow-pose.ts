// How the original's wind arrow is posed (T-157). `GuiWindHud` (`engine\game\fps\guiWindHud.cc`, Botzin's own class: stock
// Torque has none) is a `GuiTSCtrl` that draws `windarrow.dts` in its own little 3D view. Its two overrides, decompiled
// with REA/Ghidra from `botzin.patch.exe`:
//
//   * `processCameraQuery` (vtable slot 66, `bin:0x4e8dd0`): a fixed camera. The matrix is
//     `Rz(cameraRot.z) * Rx(cameraRot.x)` (`m_matF_set_euler` twice, `m_matF_x_matF`), the eye sits `cameraDist` behind
//     the origin along that matrix's Y column (`pos = -cameraDist * column1`, `bin:0x4e8e51-0x4e8e97`), and the query's
//     near, far and FOV are `0.01`, `100` and `0.8975714` rad (`bin:0x7247c4`, `0x721a00`, `0x7245a4`).
//   * `renderWorld` (slot 67, `bin:0x4e8f60`): the arrow's matrix is built from the wind in the *player's camera
//     frame*. `GameConnection::getControlCameraTransform(0, &mat)` (`bin:0x488180`) gives the camera matrix; its
//     translation is zeroed and it is inverted (`bin:0x4e8fbe-0x4e9000`); the sky's wind velocity (`Sky + 0xed8`, the
//     `windVelocity` field registered at `bin:0x60b4c7`, read by `bin:0x60b100`) is rotated by it (`MatrixF::mulV`,
//     `bin:0x40690b`), its Z is zeroed, it is normalised and `MathUtils::createOrientFromDir` (`bin:0x40db8e`, stock
//     `mathUtils.cc:18`) turns the result into the arrow's matrix (`bin:0x4e9125-0x4e91c8`). A wind shorter than 0.01
//     keeps the last direction that was long enough (`bin:0x4e9138-0x4e917c`, a function-static vector that starts at
//     (0, 1, 0), `bin:0x4e910b-0x4e9119`).
//
// So the arrow is neither world-fixed nor camera-fixed: it shows where the wind goes as seen from the camera, and turns
// as the camera turns. All of it is Torque space (+X right, +Y forward, +Z up). Pure and allocation-free after creation.

import type { Matrix4Tuple } from 'three/webgpu';

import {
  createSqrtSlots,
  sqrtSlot,
  type SqrtSlots
} from '../../../renderer/sqrt-slot.ts';

/**
 * The slots of this module's square roots (`sqrt-slot.ts`: `Math.sqrt` boxes in the baseline tiers). Typed as a pair so a
 * read needs no `?? 0`: that fallback makes the loaded double a tagged value, and V8's Maglev and Sparkplug code boxes it
 * (docs/research/hud-allocation.md, "Two more cases"; T-400).
 */
const rootSlots = createSqrtSlots() as [number, number] & SqrtSlots;

/** The axes of a rotation matrix, as its three columns (`getColumn(0..2)`). */
export type Axes = {
  readonly x: Mut3;
  readonly y: Mut3;
  readonly z: Mut3;
};

/** A vector in Torque space. */
export type Vec3 = readonly [number, number, number];

/** A mutable vector (the module's scratch storage). */
type Mut3 = [number, number, number];

/** The shortest wind that updates the remembered direction (`bin:0x721900`, the double `0.01`). */
export const WIND_MIN_LENGTH = 0.01;

/** The wind direction remembered before any wind was long enough (`bin:0x4e910b-0x4e9119` stores 0, 1, 0). */
export const INITIAL_WIND_DIRECTION: Vec3 = [0, 1, 0];

/** Creates empty axes. */
export const createAxes = (): Axes => ({
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1]
});

/**
 * The columns of `Rz(zRot) * Rx(xRot)` (`m_matF_set_euler` with only one axis non-zero, then `m_matF_x_matF(Rz, Rx)`,
 * `bin:0x4e8dd0-0x4e8e33`; stock `mMath_C.cc` `m_matF_set_euler_C`). Row-major rows of the product are
 * `(cz, sz cx, sz sx)`, `(-sz, cz cx, cz sx)`, `(0, -sx, cx)`.
 */
export const eulerAxes = (xRot: number, zRot: number, out: Axes) => {
  const sx = Math.sin(xRot);
  const cx = Math.cos(xRot);
  const sz = Math.sin(zRot);
  const cz = Math.cos(zRot);

  out.x[0] = cz;
  out.x[1] = -sz;
  out.x[2] = 0;
  out.y[0] = sz * cx;
  out.y[1] = cz * cx;
  out.y[2] = -sx;
  out.z[0] = sz * sx;
  out.z[1] = cz * sx;
  out.z[2] = cx;

  return out;
};

/** The HUD camera: axes and eye position in the arrow's own Torque space (`processCameraQuery`, `bin:0x4e8dd0`). */
export type HudCamera = {
  readonly axes: Axes;
  readonly position: Mut3;
};

/** Creates a HUD camera record to fill with {@link hudCamera}. */
export const createHudCamera = (): HudCamera => ({
  axes: createAxes(),
  position: [0, 0, 0]
});

/**
 * Fills the HUD camera for `cameraRot` (its X and Z are read; Y is ignored, `bin:0x4e8dd0`) and `cameraDist`: the eye is
 * `-cameraDist` along the camera's Y column (`bin:0x4e8e51-0x4e8e97`), looking along it at the origin.
 */
export const hudCamera = (
  xRot: number,
  zRot: number,
  distance: number,
  out: HudCamera
) => {
  eulerAxes(xRot, zRot, out.axes);
  out.position[0] = -(distance * out.axes.y[0]);
  out.position[1] = -(out.axes.y[1] * distance);
  out.position[2] = -(distance * out.axes.y[2]);

  return out;
};

/**
 * The arrow's orientation as columns: `MathUtils::createOrientFromDir(dir)` (`bin:0x40db8e`, stock `mathUtils.cc:18`).
 * `j = dir`, `i = normalize(j x (0,0,1))` (`(0,-1,0)` when that is zero), `k = i x j`; the matrix columns are `i, j, k`.
 */
export const orientFromDir = (direction: Vec3, out: Axes) => {
  const jx = direction[0];
  const jy = direction[1];
  const jz = direction[2];
  let ix = jy;
  let iy = -jx;
  const iz = 0;
  rootSlots[0] = ix * ix + iy * iy + iz * iz;
  sqrtSlot(rootSlots);

  let length = rootSlots[1];

  if (length === 0) {
    ix = 0;
    iy = -1;
    length = 1;
  }

  ix /= length;
  iy /= length;
  out.x[0] = ix;
  out.x[1] = iy;
  out.x[2] = iz;
  out.y[0] = jx;
  out.y[1] = jy;
  out.y[2] = jz;
  out.z[0] = iy * jz - iz * jy;
  out.z[1] = iz * jx - ix * jz;
  out.z[2] = ix * jy - iy * jx;

  return out;
};

/** The arrow pose: its orientation columns, the direction it was built from, and the wind direction it remembers. */
export type WindArrowPose = {
  /** The arrow's orientation columns (`createOrientFromDir`). */
  readonly axes: Axes;
  /** The wind in the camera frame, normalised with Z zeroed; the `j` column of `axes`. */
  readonly direction: Mut3;
  /** The last wind that was at least {@link WIND_MIN_LENGTH} long (the original's function-static). */
  readonly remembered: Mut3;
};

/** Creates a pose that remembers {@link INITIAL_WIND_DIRECTION}. */
export const createWindArrowPose = (): WindArrowPose => ({
  axes: createAxes(),
  direction: [0, 1, 0],
  remembered: [...INITIAL_WIND_DIRECTION]
});

/**
 * Poses the arrow for one frame (`renderWorld`, `bin:0x4e8f60`). `camera` is the control camera's rotation as columns
 * (`GameConnection::getControlCameraTransform`); `wind` is the sky's wind velocity in world space.
 *
 * `m_matF_inverse` of the rotation is its transpose, so the wind in the camera frame is `(x . w, y . w, z . w)` for the
 * camera's columns `x, y, z`. Then Z is zeroed, the vector normalised (`m_point3F_normalize`: a zero vector becomes
 * `(0, 0, 1)`, stock `mMath_C.cc:92`) and passed to `createOrientFromDir`.
 */
export const poseWindArrow = (
  camera: Axes,
  wind: Vec3,
  pose: WindArrowPose
) => {
  const { remembered } = pose;

  rootSlots[0] = wind[0] * wind[0] + wind[1] * wind[1] + wind[2] * wind[2];
  sqrtSlot(rootSlots);

  if (rootSlots[1] >= WIND_MIN_LENGTH) {
    remembered[0] = wind[0];
    remembered[1] = wind[1];
    remembered[2] = wind[2];
  }

  const wx = remembered[0];
  const wy = remembered[1];
  const wz = remembered[2];
  let vx = camera.x[0] * wx + camera.x[1] * wy + camera.x[2] * wz;
  let vy = camera.y[0] * wx + camera.y[1] * wy + camera.y[2] * wz;
  let vz = 0;
  const squared = vx * vx + vy * vy;

  if (squared === 0) {
    vx = 0;
    vy = 0;
    vz = 1;
  } else {
    rootSlots[0] = squared;
    sqrtSlot(rootSlots);

    const factor = 1 / rootSlots[1];

    vx *= factor;
    vy *= factor;
  }

  pose.direction[0] = vx;
  pose.direction[1] = vy;
  pose.direction[2] = vz;
  orientFromDir(pose.direction, pose.axes);

  return pose;
};

/**
 * The control camera's rotation columns in Torque space from a three.js camera's world matrix elements (column-major,
 * `Object3D.matrixWorld.elements`). The scene maps Torque `(x, y, z)` to three `(x, z, -y)`; a three camera looks along its
 * local -Z with +Y up and +X right, so Torque's `x` is the camera's right, `y` (forward) its negated back axis, `z` its up.
 */
export const torqueAxesOfCamera = (
  elements: Readonly<Matrix4Tuple>,
  out: Axes
) => {
  // three column 0 = right, column 1 = up, column 2 = back; Torque (tx, ty, tz) = (sx, -sz, sy).
  // WHY: `Matrix4Tuple` has no `undefined` element, so a read needs no `?? 0` (which boxes the double, T-400).
  out.x[0] = elements[0];
  out.x[1] = -elements[2];
  out.x[2] = elements[1];
  out.y[0] = -elements[8];
  out.y[1] = elements[10];
  out.y[2] = -elements[9];
  out.z[0] = elements[4];
  out.z[1] = -elements[6];
  out.z[2] = elements[5];

  return out;
};

/**
 * The Torque rotation `(i, j, k)` as a three.js basis: columns `S i`, `S k`, `-S j`, `S (x, y, z) = (x, z, -y)` (the same
 * map on both sides, as `toScene` in `wind-arrow.ts`). Written straight into the elements `Matrix4.makeBasis` would set: no scratch vectors
 * and no call, so no double is boxed crossing one in the baseline tiers (docs/research/hud-allocation.md; T-400).
 */
export const setBasis = <T extends { readonly elements: Matrix4Tuple }>(
  matrix: T,
  x: Vec3,
  y: Vec3,
  z: Vec3
) => {
  const e = matrix.elements;

  e[0] = x[0];
  e[1] = x[2];
  e[2] = -x[1];
  e[3] = 0;
  e[4] = z[0];
  e[5] = z[2];
  e[6] = -z[1];
  e[7] = 0;
  e[8] = -y[0];
  e[9] = -y[2];
  e[10] = y[1];
  e[11] = 0;
  e[12] = 0;
  e[13] = 0;
  e[14] = 0;
  e[15] = 1;

  return matrix;
};

/** What {@link poseArrowIfMoved} keeps between frames: the matrix the pose just gave, and whether the arrow was posed yet. */
export type ArrowPoseState = {
  readonly next: { readonly elements: Matrix4Tuple };
  posed: boolean;
};

/** Creates the state around a scratch matrix (`new Matrix4()`). */
export const createArrowPoseState = (next: {
  readonly elements: Matrix4Tuple;
}): ArrowPoseState => ({ next, posed: false });

/** The arrow's object: its matrix, and the world-matrix update `Object3D` gives. */
export type ArrowObject = {
  readonly matrix: { readonly elements: Matrix4Tuple };
  matrixWorldNeedsUpdate: boolean;
  updateMatrixWorld: (force?: boolean) => void;
};

/**
 * One frame of the arrow's pose (the original poses it every `renderWorld`, `bin:0x4e8f60`): the camera's Torque axes, the
 * pose, the matrix it gives, compared with the arrow's own. When any of the 16 elements differs (or the arrow was never
 * posed) the arrow takes the matrix and its world matrix is updated, and the result is `true`: the drawing is stale.
 * Otherwise nothing is touched. The pose runs every frame on purpose (see `wind-arrow.ts`); no allocation.
 */
export const poseArrowIfMoved = (
  cameraElements: Readonly<Matrix4Tuple>,
  wind: Vec3,
  control: Axes,
  pose: WindArrowPose,
  state: ArrowPoseState,
  orient: ArrowObject
) => {
  torqueAxesOfCamera(cameraElements, control);
  poseWindArrow(control, wind, pose);
  setBasis(state.next, pose.axes.x, pose.axes.y, pose.axes.z);

  const have = orient.matrix.elements;
  const want = state.next.elements;
  let moved = !state.posed;

  for (let index = 0; index < 16; index += 1) {
    if (want[index] !== have[index]) {
      moved = true;
    }
  }

  if (moved) {
    state.posed = true;
    setBasis(orient.matrix, pose.axes.x, pose.axes.y, pose.axes.z);
    orient.matrixWorldNeedsUpdate = true;
    orient.updateMatrixWorld(true);
  }

  return moved;
};

/** The HUD camera's matrix rotation: the camera's Torque axes through {@link setBasis} (`processCameraQuery`). */
export const setHudCameraBasis = <
  T extends { readonly elements: Matrix4Tuple }
>(
  matrix: T,
  view: HudCamera
) => setBasis(matrix, view.axes.x, view.axes.y, view.axes.z);
