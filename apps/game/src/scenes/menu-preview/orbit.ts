/** Click-and-drag orbit state for the menu bot preview: yaw and pitch around the framed body. */
export type Orbit = {
  /** Starts a drag for a pointer; ignores a second pointer while one is active. */
  readonly begin: (pointer: number, x: number, y: number) => boolean;
  /** Ends the drag of that pointer, returning whether it was the active one. */
  readonly end: (pointer: number) => boolean;
  /** Applies a drag move, returning whether the angles changed. */
  readonly move: (pointer: number, x: number, y: number) => boolean;
  /** Camera offset direction for the current angles, scaled by the caller. */
  readonly offset: (out: { x: number; y: number; z: number }) => void;
  /** Returns to the framed front view. */
  readonly reset: () => void;
};

/** Radians of rotation per CSS pixel of drag. */
const RADIANS_PER_PIXEL = 0.01;
/** The pitch limit keeps the body from flipping over the poles. */
const MAX_PITCH = 1.1;

/** Creates an orbit starting at the front view (`yaw = pitch = 0`, the framing the preview always had). */
export const createOrbit = (): Orbit => {
  let yaw = 0;
  let pitch = 0;
  let active: number | undefined;
  let lastX = 0;
  let lastY = 0;

  /** Starts a drag for a pointer. */
  const begin = (pointer: number, x: number, y: number) => {
    if (active !== undefined) return false;
    active = pointer;
    lastX = x;
    lastY = y;
    return true;
  };
  /** Ends the drag of that pointer. */
  const end = (pointer: number) => {
    if (active !== pointer) return false;
    active = undefined;
    return true;
  };
  /** Applies a drag move. */
  const move = (pointer: number, x: number, y: number) => {
    if (active !== pointer) return false;
    yaw -= (x - lastX) * RADIANS_PER_PIXEL;
    pitch = Math.min(
      MAX_PITCH,
      Math.max(-MAX_PITCH, pitch + (y - lastY) * RADIANS_PER_PIXEL)
    );
    lastX = x;
    lastY = y;
    return true;
  };
  /** Writes the unit offset of the camera for the current angles. */
  const offset = (out: { x: number; y: number; z: number }) => {
    out.x = Math.sin(yaw) * Math.cos(pitch);
    out.y = Math.sin(pitch);
    out.z = Math.cos(yaw) * Math.cos(pitch);
  };
  /** Returns to the front view. */
  const reset = () => {
    yaw = 0;
    pitch = 0;
    active = undefined;
  };
  return { begin, end, move, offset, reset };
};
