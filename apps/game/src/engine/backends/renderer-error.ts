// The refusal shared by the engines and the shell. It lives apart from the renderer shells so the shell can test for
// it without importing three.js into the first chunk.

/**
 * Indicates that the browser offers neither a WebGPU adapter nor a WebGL 2 context, or that three.js chose a backend
 * other than the one the shell asked for (INV-PLATFORM-001, ADR 0066).
 */
export class RendererUnavailableError extends Error {
  readonly code = 'renderer-unavailable' as const;
  readonly name = 'RendererUnavailableError';
}
