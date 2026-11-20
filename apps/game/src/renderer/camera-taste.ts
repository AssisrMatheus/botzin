// The camera's taste values (T-457, Camera FOV and Camera shake): the player's horizontal field of view and the
// multiplier on the original's explosion shake. The graphics settings write them when a choice is applied; the camera
// rig, the validation scenes and the explosion effects read them. Presentation only: the simulation, the aim maths and
// the HUD never read them. All-classic is the original's 90 degrees and shake (`MATCH_HORIZONTAL_FOV`, `bin:0x56d73a`).
// spec: docs/modern-rendering/lens-effects.md#camera-fov-and-camera-shake
import { MATCH_HORIZONTAL_FOV } from './dev-camera.ts';

/** The live values; written by `setCameraTaste`, read each frame. */
export const cameraTaste = {
  /** The third-person horizontal field of view, degrees. */
  horizontalFov: MATCH_HORIZONTAL_FOV,
  /** The multiplier on the original's explosion shake (0 starts none). */
  shakeScale: 1
};

/** Writes the taste values of an applied settings choice. */
// spec: docs/modern-rendering/lens-effects.md#camera-fov-and-camera-shake
export const setCameraTaste = (next: {
  readonly horizontalFov: number;
  readonly shakeScale: number;
}) => {
  cameraTaste.horizontalFov = next.horizontalFov;
  cameraTaste.shakeScale = next.shakeScale;
};
