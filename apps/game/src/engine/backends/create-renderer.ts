// The one way the app gets a renderer (INV-PLATFORM-001, ADR 0066): select the backend once, then hand the canvas to
// that backend's shell. Engines and scenes import this and never a shell.
// spec: docs/specs/game/engine/renderer-backends.md#selection
import { selectBackend } from './backend.ts';
import { RendererUnavailableError } from './renderer-error.ts';
import { createWebGl2Renderer } from './webgl2-shell.ts';
import { createWebGpuRenderer } from './webgpu-shell.ts';

/** Creates the renderer on the page's backend, or returns the refusal when the browser has neither backend. */
export const createRenderer = async (
  canvas: HTMLCanvasElement,
  trackTimestamp = false
) => {
  const backend = await selectBackend();

  if (backend === undefined) {
    return new RendererUnavailableError(
      'no WebGPU adapter and no WebGL 2 context (INV-PLATFORM-001)'
    );
  }

  return backend === 'webgpu'
    ? createWebGpuRenderer(canvas, trackTimestamp)
    : createWebGl2Renderer(canvas, trackTimestamp);
};
