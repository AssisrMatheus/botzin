import { expect, test } from 'bun:test';

import { backendIdOf, chooseBackend } from './backend.ts';

// spec: docs/specs/game/engine/renderer-backends.md#selection
test('INV-PLATFORM-001: WebGPU is the renderer wherever the browser has an adapter', () => {
  expect(chooseBackend('auto', { webgl2: true, webgpu: true })).toBe('webgpu');
  expect(chooseBackend('auto', { webgl2: false, webgpu: true })).toBe('webgpu');
});

test('INV-PLATFORM-001: WebGL 2 is used only where WebGPU is missing, or when the page asks for it', () => {
  expect(chooseBackend('auto', { webgl2: true, webgpu: false })).toBe('webgl2');
  expect(chooseBackend('webgl2', { webgl2: true, webgpu: true })).toBe(
    'webgl2'
  );
});

test('a browser with neither backend gets the refusal', () => {
  expect(
    chooseBackend('auto', { webgl2: false, webgpu: false })
  ).toBeUndefined();
  expect(
    chooseBackend('webgl2', { webgl2: false, webgpu: true })
  ).toBeUndefined();
});

test('the backend label comes from the marker three.js puts on the backend', () => {
  expect(backendIdOf({ backend: { isWebGLBackend: true } })).toBe('webgl2');
  expect(backendIdOf({ backend: { isWebGPUBackend: true } })).toBe('webgpu');
});
