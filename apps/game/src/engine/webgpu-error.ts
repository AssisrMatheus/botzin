// The refusal shared by the engines and the shell. It lives apart from `webgpu.ts` so the shell can test for it
// without importing three.js into the first chunk.

/** Indicates that the browser offers no WebGPU adapter, or three.js fell back to another backend. */
export class WebGpuUnavailableError extends Error {
  readonly code = 'webgpu-unavailable' as const;
  readonly name = 'WebGpuUnavailableError';
}
