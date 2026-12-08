# 0066. WebGL 2 fallback renderer shell, Classic look only

- **Status:** Accepted (owner decisions, 2026-12-08)
- **Date:** 2026-12-08

## Context

Safari 26.5 build `20624.x` is the macOS Sequoia build. WebKit exposes `navigator.gpu` only on macOS Tahoe 26, iOS 26,
iPadOS 26 and visionOS 26 (WebKit bug 299237; web.dev "WebGPU is now supported in major browsers"). No code change
enables WebGPU on those builds, so players there received the "unsupported browser" refusal under
[ADR 0002](0002-webgpu-only-renderer.md).

Measured on 2026-12-08 (RTX 3070, Chrome ANGLE/OpenGL): `?match&map=world_1&renderer=webgl2` draws terrain, sky, bot
and the canvas HUD at 120 fps with no console error (`work/t-556/wgl-match-1.png`).

On 2026-12-08 the owner amended INV-PLATFORM-001 so WebGPU stays primary wherever an adapter exists, and a browser
without WebGPU renders on three.js's WebGL 2 backend locked to the Classic look. This ADR supersedes
[ADR 0002](0002-webgpu-only-renderer.md).

## Decision

- Split renderer startup under `apps/game/src/engine/backends/` into backend selection (`backend.ts`,
  `create-renderer.ts`), one shell per backend (`webgpu-shell.ts`, `webgl2-shell.ts`), shared output settings
  (`output-settings.ts`), and the refusal error (`renderer-error.ts`). No engine or scene imports a shell directly.
- Select WebGPU wherever `navigator.gpu.requestAdapter()` yields an adapter. Select WebGL 2 only when no WebGPU adapter
  is available, or when the explicit `?renderer=webgl2` test knob is set.
- When a browser offers neither WebGPU nor WebGL 2, return `RendererUnavailableError` and show the refusal message
  naming both.
- Implement the fallback with three.js `WebGPURenderer` on its WebGL 2 backend (`forceWebGL: true`), sharing every TSL
  material and the render pipeline with the WebGPU shell.
- Lock the WebGL 2 shell to the Classic look: `readDeviceFacts` sets `classicOnly: true` and `compute: false`, and the
  settings resolver adapts every look setting to its `classic` value under rule `webgl2-classic-only` so the options
  screen explains why. Player comfort settings (`cameraFov`, `cameraShake`, `limitFps`, `targetFps`) stay editable.

## Why

Three options were compared:

1. **three.js `WebGPURenderer` on its WebGL 2 backend, Classic look only (chosen).** Shares the same `three/webgpu`
   renderer, `RenderPipeline`, and every TSL material with WebGPU, so no second material or shader codebase is written
   or maintained. Locking it to Classic keeps Modern's compute-only features out of WebGL 2 without inventing
   per-feature WebGL 2 fallbacks.
2. **three.js `WebGPURenderer` on its WebGL 2 backend, all presets (rejected).** Modern presets rely on WebGPU compute
   shaders and storage buffers. Supporting Modern on WebGL 2 would require non-compute fallbacks, larger test matrices
   and visual divergence for a fallback path.
3. **A separate legacy `WebGLRenderer` with non-TSL materials (rejected).** Duplicates every material, lighting path
   and post-process stage in GLSL alongside TSL, doubling renderer maintenance and drift risk.

## Consequences

- There are now two backends to test (WebGPU and WebGL 2, via `?renderer=webgl2` and `--backend webgl2`). WebGL 2
  frames are never compared against WebGPU goldens.
- Compute-only features stay off on WebGL 2 (`compute: false`), and every graphics look setting resolves to Classic.
- The WebGL 2 frame is single-sample: its backend cannot multisample a pass that shares its depth texture, so the
  pipeline asks for no samples there. The canvas is always 8-bit rather than half-float.
- Safari's WebGL 2 has not yet been run on a real Mac (no macOS host here); Chrome's WebGL 2 is the current test
  target.
- On this Linux host, Chrome launched with `--enable-features=Vulkan` composites no WebGL canvas at all; WebGL 2
  browser sessions must drop that flag.
