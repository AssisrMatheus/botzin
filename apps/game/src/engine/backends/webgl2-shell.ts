// The WebGL 2 renderer shell (INV-PLATFORM-001 as amended 2026-12-08, ADR 0066): three.js's `WebGPURenderer` on its
// WebGL 2 backend, for a browser without WebGPU. It shares every TSL material with the WebGPU shell and runs the
// Classic look only; what it cannot run is listed in the spec.
// spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
import { WebGPURenderer } from 'three/webgpu';

import { applyOutputSettings, OUTPUT_SETTINGS } from './output-settings.ts';
import { RendererUnavailableError } from './renderer-error.ts';

/** Creates the renderer on the canvas and checks that its backend is WebGL 2; otherwise returns the refusal. */
export const createWebGl2Renderer = async (
  canvas: HTMLCanvasElement,
  trackTimestamp = false
) => {
  const renderer = new WebGPURenderer({
    antialias: true,
    canvas,
    forceWebGL: true,
    outputBufferType: OUTPUT_SETTINGS.bufferType,
    trackTimestamp
  });

  applyOutputSettings(renderer);

  try {
    await renderer.init();
  } catch (error) {
    void renderer.dispose();

    return new RendererUnavailableError(
      `WebGL 2 could not start: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  // Not `constructor.name`: production builds minify class names.
  if (!('isWebGLBackend' in renderer.backend)) {
    void renderer.dispose();

    return new RendererUnavailableError(
      'three.js chose a backend other than WebGL 2 (ADR 0066)'
    );
  }

  return renderer;
};
