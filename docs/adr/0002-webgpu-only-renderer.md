# 0002. three.js WebGPURenderer only, with no WebGL fallback

- **Status:** Superseded by 0066
- **Date:** 2026-10-30

## Context

The project goal says the renderer uses modern WebGPU, not WebGL. three.js's `WebGPURenderer` falls back to a WebGL2 backend automatically when WebGPU isn't available.

## Decision

Import from `three/webgpu`, write shaders in TSL, and check for `navigator.gpu` before creating the renderer. Without WebGPU, show an "unsupported browser" message instead of falling back.

## Why

A single backend halves the test surface and allows WebGPU-only features (compute shaders, storage buffers) for terrain, particles and skinning.

## Consequences

Some browsers and devices can't run the game. This is accepted.
