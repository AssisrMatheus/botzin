// The output settings both renderer shells apply (ADR 0015, decision 4; ADR 0066).
import {
  HalfFloatType,
  NoToneMapping,
  SRGBColorSpace,
  type WebGPURenderer
} from 'three/webgpu';

/**
 * The output settings, set on the renderer in code instead of left to three.js defaults (ADR 0015, decision 4). The
 * original is display-referred 8-bit, so tone mapping is the identity and the encode is sRGB. The scene is rendered
 * into a linear half-float target (`outputBufferType`), which later effects (bloom) read. On WebGPU the canvas itself
 * is half-float too (`canvasType`, `rgba16float`) and keeps the `standard` canvas tone mapping, so it still clamps at
 * display white: an 8-bit canvas showed linear 8-bit banding in dark gradients on macOS (ADR 0015 amendment). A browser
 * that refuses an `rgba16float` canvas (Firefox) gets the preferred 8-bit canvas instead (`supportsHalfFloatCanvas`).
 * A WebGL 2 canvas is always 8-bit.
 */
export const OUTPUT_SETTINGS = {
  bufferType: HalfFloatType,
  canvasType: HalfFloatType,
  colorSpace: SRGBColorSpace,
  exposure: 1,
  toneMapping: NoToneMapping
} as const;

/** Applies the output settings and the fixed pixel ratio to a renderer that is not initialised yet. */
export const applyOutputSettings = (renderer: WebGPURenderer) => {
  renderer.toneMapping = OUTPUT_SETTINGS.toneMapping;
  renderer.toneMappingExposure = OUTPUT_SETTINGS.exposure;
  renderer.outputColorSpace = OUTPUT_SETTINGS.colorSpace;
  renderer.setPixelRatio(1);

  // spec: docs/research/hud-allocation.md#cause-1-vector3-threejs-r186-found
  // WHY: three.js r186 gives the canvas depth texture an image of `{ width: undefined, height: undefined }`
  // (CanvasTarget.js:92, DepthTexture.js:36); the first render's `getDepthBuffer` reads it through
  // `TextureSource.getSize` -> `Vector3.set(undefined, undefined, 1)` (TextureSource.js:97,
  // WebGPUTextureUtils.js:582), which makes every Vector3 `x`/`y` field Tagged and boxes each double stored later.
  // The values are only compared with `===` against the drawing-buffer size, so -1 (never a size) changes no frame.
  const depthImage = renderer.getCanvasTarget().depthTexture.image;
  depthImage.width = -1;
  depthImage.height = -1;
};
