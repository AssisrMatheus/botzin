# T-009: Spike — render a DTS shape in three.js WebGPU

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** the shape renders in WebGPU with the node count, mesh count and animation length read from the DTS/DSQ (if converted, the glTF also passes the Khronos glTF validator); a screenshot is compared with the original in Wine
- **Attempts:** 1/3
- **Depends on:** T-004, T-011 (glTF route chosen by T-004)

## Objective

Render `data/shapes/player/bot12/player.dts` with one DSQ animation in a three.js `WebGPURenderer` scene, by the
route T-004 chose: a direct DTS loader, or glTF (textures as WebP or AVIF) through the stock `GLTFLoader`
(INV-ASSETS-001).

## Done when

- [x] No WebGL fallback (INV-PLATFORM-001): the spike imports `three/webgpu`, sets `forceWebGL: false`, throws without `navigator.gpu`, and the oracle asserts `renderer.backend` is `WebGPUBackend`
- [ ] Mesh, materials and skeleton correct; one animation plays. Counts and clip length pass the oracle; the look (pose, camera, texture) is an owner check against the original, which could not be captured yet (see Questions)

## Questions

- **Owner check (visual):** compare `work/t-009/shots/spike-front-t0.png`, `spike-side-t0.png` and `spike-front-t5.png` with the original
  showing bot12. The original could not be driven to a bot12 view: it boots under Wine and Xvfb and the login screen was captured
  (`work/t-009/shots/wine-first.png`), but bot12 is item 24 `Bot12Shape` ("G1 THINSMART", `base/main.cs:610`) in the MASE inventory, and
  OFFLINE mode only offers bot01 (`base/main.cs:32-36`). Reaching a bot12 view needs T-010 (client against OpenMASE: log in, buy or grant
  item 24, start a match). Should T-009 wait for T-010, or is the owner's eye on the spike screenshots enough?

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** standalone Vite page in `work/t-009/` (three 0.187, `three/webgpu`, stock `GLTFLoader`, TSL `colorNode` on
  `MeshStandardNodeMaterial`) loading `work/converted/data/shapes/player/bot12/player.glb`, playing clip `root`; `oracle.mjs` drives
  Chrome 152 (agent-browser's download) through `playwright-core`, reads the page's counts and compares them with
  `pnpm --filter @botzin/asset-headers start file` for `player.dts` and `player_root.dsq`.
- **Oracle:** `node work/t-009/oracle.mjs` -> PASS (first line: `PASS T-009 bot12 player.glb in three.js WebGPURenderer`)
- **Output:** backend `WebGPUBackend`; nodes 30 = 30; meshes 8 (+0 null) = 8; clip `root` 16.700002 s vs DSQ `seconds` 16.7;
  8 skinned meshes, 19 joints, 33 animations. `dts-to-gltf verify` (Khronos validator) also PASS 121/121.
- **Learned:**
  - Chrome's `--headless` has no usable WebGPU here: GPU log shows `vkCreateInstance() failed: -7` and `Could not find
SharedImageBackingFactory ... WebgpuSwapChainTexture`; canvas screenshots are blank and readbacks fail with "Instance dropped".
    The oracle therefore runs a windowed Chrome on Xvfb on Linux (`xvfb-run`), `--headless` elsewhere. `T009_HEADLESS=1` forces headless.
  - Even then a screenshot of the WebGPU canvas is blank, so the page renders to an `UnsignedByteType` render target, reads pixels with
    `readRenderTargetPixelsAsync` and `png.mjs` encodes them. (A 2D-canvas `putImageData` copy also came out blank.)
  - Vite's file watcher must be off (`watch: null`): a Wine prefix inside the root made it run out of memory.
  - Original in Wine: boots to the login screen, captured with ImageMagick `import -window root` (`wine-shot.sh`). bot12 is not
    reachable offline (see Questions).
- **Next:** owner compares screenshots; if the owner wants the Wine pose match, do it after T-010.

### Review: 2026-10-30, orchestrator

- **Oracle (automated part):** PASS, re-run: `PASS T-009 bot12 player.glb in three.js WebGPURenderer` (`node
work/t-009/oracle.mjs`; backend `WebGPUBackend`, nodes 30/30, meshes 8/8, `root` clip 16.700 s vs 16.7). The
  orchestrator viewed `spike-front-t0.png`: textured, coherent skeleton. Oracle line unchanged.
- **Visual comparison with the original:** owner rule 2026-10-30 says agents review, not the owner. A bot12 view in
  the original needs T-010 (OpenMASE), so the comparison is split into T-028 (agent review after T-010). Headless
  WebGPU fails on this machine (`vkCreateInstance() failed: -7`); the oracle uses windowed Chrome on Xvfb.
