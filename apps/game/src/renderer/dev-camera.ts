// Dev only (T-096): the `?debug&camera=<x,y,z>;<tx,ty,tz>;<fov>` seam that places and freezes the match camera in
// Torque world coordinates. `scenes/match/debug-seam.ts` and `scenes/match/camera-rig.ts` import this module and is itself imported only behind
// `import.meta.env.DEV` (`Game.tsx`), so production builds never contain it (`e2e/camera.ts` greps the build for
// `DEV_CAMERA_MARKER`).
import type { PerspectiveCamera } from 'three/webgpu';

/** A string that appears in the build only if this module does; the production check looks for it. */
export const DEV_CAMERA_MARKER = 'botzin-dev-camera-seam';

/** A camera placed in Torque world coordinates. */
export type DevCamera = {
  readonly fovAxis: FovAxis;
  /** The field of view in degrees. */
  readonly fovDegrees: number;
  readonly position: TorqueVector;
  readonly target: TorqueVector;
};

/** Which image axis the field of view measures. Torque's `fov` is horizontal; three.js' is vertical. */
export type FovAxis = 'horizontal' | 'vertical';

/** A three-component vector in Torque world axes: x east, y north, z up. */
export type TorqueVector = readonly [number, number, number];

/** Indicates that the `camera` parameter is not `x,y,z;tx,ty,tz;fov`. */
export class DevCameraError extends Error {
  readonly code = 'dev-camera' as const;
  readonly name = 'DevCameraError';

  /** Creates the failure for one rejected parameter. */
  constructor(
    readonly value: string,
    readonly reason: string
  ) {
    super(`camera=${value}: ${reason}`);
  }
}

const FOV_PATTERN = /^(?<degrees>[0-9]*\.?[0-9]+)(?<axis>[hv]?)$/u;

/** Reads `x,y,z` as three finite numbers. */
const parseVector = (text: string): TorqueVector | undefined => {
  const parts = text.split(',').map((part) => Number(part.trim()));
  const [x, y, z] = parts;

  return parts.length === 3 &&
    parts.every((part) => Number.isFinite(part)) &&
    x !== undefined &&
    y !== undefined &&
    z !== undefined
    ? [x, y, z]
    : undefined;
};

/**
 * Parses `<x,y,z>;<tx,ty,tz>;<fov>`: the eye and the look-at point in Torque world coordinates, then the field of view
 * in degrees. A bare number is the vertical field of view (the port's own); a trailing `h` marks Torque's horizontal one
 * (the reference captures record 1.5708 rad, so `90h`), a trailing `v` the vertical one explicitly.
 */
export const parseDevCamera = (value: string): DevCamera | DevCameraError => {
  const fields = value.split(';');
  const [eye, look, fov] = fields;
  const position = eye === undefined ? undefined : parseVector(eye);
  const target = look === undefined ? undefined : parseVector(look);
  const match = fov === undefined ? null : FOV_PATTERN.exec(fov.trim());

  if (fields.length !== 3 || position === undefined || target === undefined) {
    return new DevCameraError(value, 'expected x,y,z;tx,ty,tz;fov');
  }

  const degrees = Number(match?.groups?.degrees);

  if (match === null || !(degrees > 0 && degrees < 180)) {
    return new DevCameraError(value, 'fov must be 0..180 degrees, then h or v');
  }

  if (
    position[0] === target[0] &&
    position[1] === target[1] &&
    position[2] === target[2]
  ) {
    return new DevCameraError(value, 'eye and target are the same point');
  }

  return {
    fovAxis: match.groups?.axis === 'h' ? 'horizontal' : 'vertical',
    fovDegrees: degrees,
    position,
    target
  };
};

/** Torque (x east, y north, z up) to three.js (x east, y up, -z north): `(x, y, z)` becomes `(x, z, -y)`. */
export const torqueToScene = ([x, y, z]: TorqueVector): TorqueVector => [
  x,
  z,
  -y
];

/** Scene (three.js) axes back to Torque's: the inverse of `torqueToScene`. */
export const sceneToTorque = ([x, y, z]: TorqueVector): TorqueVector => [
  x,
  -z,
  y
];

/** The vertical field of view, in degrees, that gives a horizontal one of `horizontal` degrees at `aspect` (w / h). */
export const verticalFov = (horizontal: number, aspect: number) =>
  (2 * Math.atan(Math.tan((horizontal * Math.PI) / 360) / aspect) * 180) /
  Math.PI;

/**
 * The original's horizontal field of view, in degrees, at every aspect (ADR 0018 Decision 7 d; T-131).
 * Evidence: the ADR's cited 90-degree horizontal FOV of the original.
 */
export const MATCH_HORIZONTAL_FOV = 90;

/**
 * Sets the match camera's vertical FOV for its current aspect from a horizontal one (the original's by default; the
 * player's Camera FOV, T-457), and updates the projection.
 */
export const applyMatchFov = (
  camera: PerspectiveCamera,
  horizontal: number = MATCH_HORIZONTAL_FOV
) => {
  camera.fov = verticalFov(horizontal, camera.aspect);
  camera.updateProjectionMatrix();
};

/** The far plane without a `Sky` (`GameProcessCameraQuery`, `bin:0x484158`: `fld [0x722df4]` = 1000.0f; stock `game.cc:634`). */
export const NO_SKY_FAR_PLANE = 1000;

/**
 * The match camera's far plane: the sky's `visibleDistance`, 500 on every map but one that says otherwise (T-279).
 * `GameProcessCameraQuery` (`bin:0x4840e0`) stores `[sky + 0xe44]` (`Sky::getVisibleDistance`, `bin:0x482ae0`) in
 * `CameraQuery.farPlane` (`[esi+8]`, `bin:0x484162`) and `GuiTSCtrl::onRender` (`bin:0x56d650`) passes
 * `[this + 0x1b8]` (that field) to `dglSetFrustum` (`bin:0x56d87c`), as stock `game.cc:632`. The GL far plane clips
 * everything past it (terrain, water, shapes); the sky box draws within it (`sky.cc:1170`).
 */
export const matchFarPlane = (visibleDistance: number | undefined) =>
  visibleDistance ?? NO_SKY_FAR_PLANE;

/** Sets the match camera's far plane from the map's sky and updates the projection. */
export const applyMatchFarPlane = (
  camera: PerspectiveCamera,
  visibleDistance: number | undefined
) => {
  camera.far = matchFarPlane(visibleDistance);
  camera.updateProjectionMatrix();
};

/** The vertical field of view three.js needs for a placed camera at `aspect`. */
export const sceneFov = (camera: DevCamera, aspect: number) =>
  camera.fovAxis === 'vertical'
    ? camera.fovDegrees
    : verticalFov(camera.fovDegrees, aspect);

/** Places `camera` at the dev camera and aims it; call it each frame, so nothing else moves the camera. */
export const applyDevCamera = (
  camera: PerspectiveCamera,
  placed: DevCamera
) => {
  const [px, py, pz] = torqueToScene(placed.position);
  const [tx, ty, tz] = torqueToScene(placed.target);

  camera.up.set(0, 1, 0);
  camera.position.set(px, py, pz);
  camera.lookAt(tx, ty, tz);
  camera.fov = sceneFov(placed, camera.aspect);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
};
