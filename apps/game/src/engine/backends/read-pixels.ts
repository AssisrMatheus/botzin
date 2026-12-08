// A render target's pixels, top row first on both backends (ADR 0066). three.js r187 returns what the backend reads:
// WebGPU rows run top to bottom, and WebGL 2 `readPixels` rows run bottom to top.
// spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
import type { RenderTarget, WebGPURenderer } from 'three/webgpu';

import { backendIdOf } from './backend.ts';

/** Reverses the row order of tightly packed pixels, in a new array. */
export const flipRows = (
  pixels: Uint8Array,
  width: number,
  height: number
): Uint8Array => {
  const stride = pixels.length / height;
  const flipped = new Uint8Array(pixels.length);

  if (!Number.isInteger(stride) || stride < width)
    return Uint8Array.from(pixels);

  for (let row = 0; row < height; row += 1) {
    flipped.set(
      pixels.subarray(row * stride, (row + 1) * stride),
      (height - 1 - row) * stride
    );
  }

  return flipped;
};

/** Reads an 8-bit render target's whole area as a copy, top row first. A debug and test readback, never per frame. */
export const readTargetPixels = async (
  renderer: WebGPURenderer,
  target: RenderTarget,
  width: number,
  height: number
): Promise<Uint8Array> => {
  const pixels = Uint8Array.from(
    await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height)
  );

  return backendIdOf(renderer) === 'webgl2'
    ? flipRows(pixels, width, height)
    : pixels;
};
