// WebGPU or an accessible refusal (INV-PLATFORM-001, ADR 0002), shared by the demo engine and the match engine.
import {
  HalfFloatType,
  NoToneMapping,
  SRGBColorSpace,
  WebGPURenderer
} from 'three/webgpu';

import { WebGpuUnavailableError } from './webgpu-error.ts';

/** Whether `navigator.gpu` exists and yields an adapter. Checked first so three.js never tries WebGL2. */
export const hasWebGpuAdapter = async () => {
  const gpu: unknown = Reflect.get(navigator, 'gpu');

  if (
    typeof gpu !== 'object' ||
    gpu === null ||
    !('requestAdapter' in gpu) ||
    typeof gpu.requestAdapter !== 'function'
  ) {
    return false;
  }

  const adapter: unknown = await Reflect.apply(gpu.requestAdapter, gpu, []);

  return adapter !== null && adapter !== undefined;
};

/**
 * The output settings, set on the renderer in code instead of left to three.js defaults (ADR 0015, decision 4). The
 * original is display-referred 8-bit, so tone mapping is the identity and the encode is sRGB. The scene is rendered
 * into a linear half-float target (`outputBufferType`), which later effects (bloom) read.
 */
export const OUTPUT_SETTINGS = {
  bufferType: HalfFloatType,
  colorSpace: SRGBColorSpace,
  exposure: 1,
  toneMapping: NoToneMapping
} as const;

/** Creates the renderer on the canvas and checks that its backend is WebGPU; otherwise returns the refusal. */
export const createWebGpuRenderer = async (
  canvas: HTMLCanvasElement,
  trackTimestamp = false
) => {
  if (!(await hasWebGpuAdapter())) {
    return new WebGpuUnavailableError(
      'navigator.gpu is missing or has no adapter (WebGPU only, INV-PLATFORM-001)'
    );
  }

  const renderer = new WebGPURenderer({
    antialias: true,
    canvas,
    forceWebGL: false,
    outputBufferType: OUTPUT_SETTINGS.bufferType,
    trackTimestamp
  });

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

  await renderer.init();

  // Not `constructor.name`: production builds minify class names.
  if (!('isWebGPUBackend' in renderer.backend)) {
    void renderer.dispose();

    return new WebGpuUnavailableError(
      'three.js chose a backend other than WebGPU (INV-PLATFORM-001)'
    );
  }

  return renderer;
};
