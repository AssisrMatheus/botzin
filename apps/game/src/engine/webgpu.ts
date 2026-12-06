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
 * into a linear half-float target (`outputBufferType`), which later effects (bloom) read. The canvas itself is
 * half-float too (`canvasType`, `rgba16float`) and keeps the `standard` canvas tone mapping, so it still clamps at
 * display white: an 8-bit canvas showed linear 8-bit banding in dark gradients on macOS (ADR 0015 amendment). A browser
 * that refuses an `rgba16float` canvas (Firefox) gets the preferred 8-bit canvas instead (`supportsHalfFloatCanvas`).
 */
export const OUTPUT_SETTINGS = {
  bufferType: HalfFloatType,
  canvasType: HalfFloatType,
  colorSpace: SRGBColorSpace,
  exposure: 1,
  toneMapping: NoToneMapping
} as const;

/** The part of a `GPUCanvasContext` the canvas tone mapping needs (no WebGPU types in the TypeScript lib here). */
type CanvasConfigurer = {
  configure: (configuration: object) => void;
};

/** Whether a canvas context has a `configure` method. */
const isConfigurer = (context: unknown): context is CanvasConfigurer =>
  typeof context === 'object' &&
  context !== null &&
  'configure' in context &&
  typeof context.configure === 'function';

/** The canvas contexts whose `configure` is already wrapped (a canvas reused by a later renderer is wrapped once). */
const STANDARD_CONTEXTS = new WeakSet<object>();

/**
 * Keeps the canvas on the `standard` canvas tone mapping. three.js r187 configures a half-float canvas with `extended`
 * (`WebGPUBackend.js` `get context`), which would show values above 1 brighter than white on HDR displays, and it
 * configures the canvas again after every resize (`updateSize` drops its context data). The port's output is
 * display-referred, so it stays clamped to 0..1 as the 8-bit canvas was: the canvas's own context (the object three
 * gets back from `getContext('webgpu')`) has its `configure` wrapped once, before three uses it.
 */
// spec: docs/adr/0015-renderer-pipeline-seams.md#amendment-2026-12-04-half-float-canvas
const keepStandardCanvas = (canvas: HTMLCanvasElement) => {
  const context: unknown = canvas.getContext('webgpu');

  if (!isConfigurer(context) || STANDARD_CONTEXTS.has(context)) return;

  STANDARD_CONTEXTS.add(context);

  const configure = context.configure.bind(context);

  /** Configures the canvas as asked, on the `standard` canvas tone mapping. */
  context.configure = (configuration: object) => {
    configure({ ...configuration, toneMapping: { mode: 'standard' } });
  };
};

/** Calls a method of a WebGPU object by name (no WebGPU types in the TypeScript lib here); throws when it is missing. */
const callMethod = (target: unknown, name: string, ...args: unknown[]) => {
  const method: unknown =
    typeof target === 'object' && target !== null
      ? Reflect.get(target, name)
      : undefined;

  if (typeof method !== 'function') {
    throw new TypeError(`WebGPU object has no ${name} method`);
  }

  const result: unknown = Reflect.apply(method, target, args);

  return result;
};

/**
 * Configures a scratch canvas as `rgba16float` on a scratch device. `configure` throws a `TypeError` at once for a
 * format outside the browser's supported context formats, which is how Firefox refuses it.
 */
const probeHalfFloatCanvas = async () => {
  try {
    const adapter = await callMethod(
      Reflect.get(navigator, 'gpu'),
      'requestAdapter'
    );
    const device = await callMethod(adapter, 'requestDevice');
    const context: unknown = document
      .createElement('canvas')
      .getContext('webgpu');

    try {
      callMethod(context, 'configure', { device, format: 'rgba16float' });
      callMethod(context, 'unconfigure');

      return true;
    } finally {
      callMethod(device, 'destroy');
    }
  } catch {
    return false;
  }
};

/** The one probe result of this page: the answer cannot change while the page lives. */
let halfFloatCanvas: Promise<boolean> | undefined;

/**
 * Whether this browser accepts an `rgba16float` canvas. Firefox does not yet (its `configure` throws, bug 1834395),
 * so the renderer asks first and falls back to the preferred 8-bit canvas format instead of failing to start.
 */
// spec: docs/adr/0015-renderer-pipeline-seams.md#amendment-2026-12-06-8-bit-canvas-fallback
export const supportsHalfFloatCanvas = () => {
  halfFloatCanvas ??= probeHalfFloatCanvas();

  return halfFloatCanvas;
};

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

  // Asked before the canvas gets its own context, so the probe never touches it.
  const halfFloat = await supportsHalfFloatCanvas();

  keepStandardCanvas(canvas);

  const renderer = new WebGPURenderer({
    antialias: true,
    canvas,
    forceWebGL: false,
    outputBufferType: OUTPUT_SETTINGS.bufferType,
    // Left unset, three.js uses `navigator.gpu.getPreferredCanvasFormat()` (`WebGPUUtils.js`).
    ...(halfFloat ? { outputType: OUTPUT_SETTINGS.canvasType } : {}),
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
