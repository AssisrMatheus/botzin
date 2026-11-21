// The output and lens part of a resolved settings mix as data (T-457): the output transform (from the lighting model,
// ADR 0051), depth of field, motion blur, the display-slot lens (aberration, distortion) and the camera's taste values
// (FOV, shake). The pipeline builds exactly what this says (`pipeline.setLens`), so all-classic builds nothing. Pure
// data: it imports no three.js, so Bun tests run it without a GPU.
// spec: docs/modern-rendering/lens-effects.md

/** The camera's taste values of a mix (presentation only; never read by the simulation, the aim or the HUD). */
export type CameraTaste = {
  /** The third-person horizontal field of view, degrees. */
  readonly horizontalFov: number;
  /** The multiplier on the original's explosion shake. */
  readonly shakeScale: number;
};

/** The depth-of-field technique of a Depth effects level. */
export type DofKind = 'bokeh' | 'gaussian';

/** The output and lens pieces of one frame. */
export type LensSetup = {
  /** Red and blue split toward the corners (`display`). */
  readonly aberration: boolean;
  /** Barrel distortion (`display`). */
  readonly distortion: boolean;
  /** Depth of field, or `null` for none: the technique and its blur scale (0.5 or 1 of the output). */
  readonly dof: null | { readonly kind: DofKind; readonly scale: number };
  /** The motion blur amount, 0 to 1 of the frame interval; 0 is no stage. */
  readonly motionBlur: number;
  /** The output transform: the original's identity, or the Modern curve of ADR 0051. */
  readonly output: 'identity' | 'modern';
};

/** The Classic output and lens: nothing built. */
export const CLASSIC_LENS: LensSetup = {
  aberration: false,
  distortion: false,
  dof: null,
  motionBlur: 0,
  output: 'identity'
};

/** The original's camera: 90 degrees horizontal (`bin:0x56d73a`, ADR 0018 Decision 3) and its own shake. */
export const CLASSIC_CAMERA: CameraTaste = { horizontalFov: 90, shakeScale: 1 };

/** A number parameter in `[min, max]`, or `fallback` when absent or not a finite number. */
const numberIn = (
  value: unknown,
  min: number,
  max: number,
  fallback: number
) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;

/** Reads the output and lens setup from a resolver's parameters (`ResolvedSettings.params`). */
// spec: docs/modern-rendering/lens-effects.md#the-output-transform
export const lensSetupOf = (
  params: Readonly<Record<string, unknown>>
): LensSetup => {
  const kind = params['dof.kind'];
  const scale = numberIn(params['dof.scale'], 0.25, 1, 0.5);

  return {
    aberration: params['lens.chromaticAberration'] === true,
    distortion: params['lens.distortion'] === true,
    dof: kind === 'bokeh' || kind === 'gaussian' ? { kind, scale } : null,
    motionBlur: numberIn(params['motionBlur.amount'], 0, 1, 0),
    // ADR 0051: a real-time frame is lit in physical units and needs the curve; the baked frame keeps the original's.
    output: params['lighting.model'] === 'realtime' ? 'modern' : 'identity'
  };
};

/** Reads the camera's taste values from a resolver's parameters. */
// spec: docs/modern-rendering/lens-effects.md#camera-fov-and-camera-shake
export const cameraTasteOf = (
  params: Readonly<Record<string, unknown>>
): CameraTaste => ({
  horizontalFov: numberIn(
    params['camera.horizontalFov'],
    70,
    110,
    CLASSIC_CAMERA.horizontalFov
  ),
  shakeScale: numberIn(
    params['camera.shakeScale'],
    0,
    1,
    CLASSIC_CAMERA.shakeScale
  )
});

/** Whether two setups build the same output and lens. */
export const sameLens = (left: LensSetup, right: LensSetup) =>
  left.aberration === right.aberration &&
  left.distortion === right.distortion &&
  left.motionBlur === right.motionBlur &&
  left.output === right.output &&
  left.dof?.kind === right.dof?.kind &&
  left.dof?.scale === right.dof?.scale;
