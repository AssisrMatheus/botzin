// The one way the app gets a renderer (INV-PLATFORM-001, ADR 0066): select the backend once, then hand the canvas to
// that backend's shell. Engines and scenes import this and never a shell.
// spec: docs/specs/game/engine/renderer-backends.md#selection
import {
  fallBackToWebGl2,
  hasWebGl2Context,
  selectBackend
} from './backend.ts';
import { RendererUnavailableError } from './renderer-error.ts';
import { createWebGl2Renderer } from './webgl2-shell.ts';
import { createWebGpuRenderer } from './webgpu-shell.ts';

/**
 * Creates the renderer on the page's backend, or returns the refusal when the browser has neither backend. A WebGPU
 * start that fails falls back to WebGL 2 for the rest of the page.
 */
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

  if (backend === 'webgl2') return createWebGl2Renderer(canvas, trackTimestamp);

  let failure: unknown;
  const renderer = await createWebGpuRenderer(canvas, trackTimestamp).catch(
    (error: unknown) => {
      failure = error;

      return undefined;
    }
  );

  if (renderer !== undefined && !(renderer instanceof RendererUnavailableError))
    return renderer;

  // An adapter answered but WebGPU did not start (a refused device, a blocklisted driver): WebGL 2 takes over without
  // asking the player. A canvas that already holds a WebGPU context cannot get a WebGL 2 one; then the first failure
  // stands.
  const fallback = hasWebGl2Context()
    ? await createWebGl2Renderer(canvas, trackTimestamp)
    : undefined;

  if (fallback === undefined || fallback instanceof RendererUnavailableError) {
    if (renderer === undefined) throw failure;

    return renderer;
  }

  fallBackToWebGl2();

  return fallback;
};
