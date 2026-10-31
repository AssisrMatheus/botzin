# T-014: TER terrain direct loader

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** a Rust crate parses all 9 `.ter` files under `work/assets/` (natively and built to WebAssembly) and, for each, its heightfield min/max height and material list equal those printed by `@botzin/asset-headers`; `rust-gate negative` passes for it; and an agent-browser test renders `world_1`'s terrain in three.js `WebGPURenderer` (no WebGL) from heights the WebAssembly module provides, with no console errors
- **Attempts:** 2/3
- **Depends on:** T-004

## Objective

Parse TER v3 in Rust (INV-STRUCTURE-005/-006: the same parser serves the simulation's `WorldQuery`, ADR 0011, and the
renderer through WebAssembly); the TypeScript shell only builds the three.js mesh and TSL material blending from the
data WebAssembly hands it. Orchestrator changed the Oracle line before any attempt (2026-10-30).

## Done when

- [x] Heightfield, material map and texture blend rendered
- [x] No WebGL fallback (INV-PLATFORM-001)

## Notes / evidence

`research/asset-formats.md`: TER 3, parsed to the last byte; route is a direct loader.

## Questions

## Attempt log

### Attempt 1 — 2026-10-30 (Codex re-analyst)

- Added a checked TER v3 Rust parser for heights, packed material flags, names, alpha layers and editor scripts.
- Native `cargo test -p botzin-terrain --test assets -- --ignored` compares all nine files' ranges and names against `asset-headers`: PASS.
- `rust-gate negative packages/terrain`: PASS (9/9); the asset parity test is explicitly run because original files are not redistributable.
- Oracle: FAIL / incomplete: no C-ABI WebAssembly bridge, WASM comparison or three.js WebGPU renderer and agent-browser e2e yet.
- Next: implement the ABI and tests, implement TSL alpha blending and browser oracle, then rerun every gate.

### Attempt 2 - 2026-10-30 (Claude re-analyst)

- `packages/terrain`: added `src/ffi.rs` (C ABI, opaque handle, one `unsafe` op per block, tests run native and in WebAssembly),
  `examples/digest.rs` (native reference output), `src/terrain-wasm.ts` (shell) and `src/terrain-wasm.test.ts`. `rust-gate build-wasm`
  gives `dist/botzin_terrain.wasm` (31 KB).
- `bun test src` in `packages/terrain`: 6 pass. WebAssembly arrays for all 9 `.ter` files (heights, flags, every alpha map, min/max,
  material names) equal the native digest; range and materials equal `@botzin/asset-headers`.
- New `packages/terrain-view` (three 0.186, `three/webgpu`): `terrain-mesh.ts` (pure geometry, tested for wrap, scale, winding),
  `terrain-material.ts` (TSL: sum of `texture(material) * texture(alpha)`, per `blender.cc`), `terrain-view.ts`, and the e2e in `e2e/`.
- `bun run e2e/run.ts`: `PASS terrain-view e2e: world_1 terrain rendered by WebGPUBackend from WebAssembly heights 0..3360, 577832
terrain pixels, console empty` (also without `DISPLAY` set, where agent-browser starts Xvfb). Screenshot `work/t-014/world_1-webgpu.png`.
- `rust-gate negative packages/terrain`: PASS 9/9, baseline clean. `cargo test -p botzin-terrain --test assets -- --ignored`: PASS.
- Oracle: PASS on every part. Findings in `research/asset-formats.md` (TER section). Left for the orchestrator (outside my write scope):
  move this task to `done/`, `docs/progress.md`, glossary. Follow-ups: detail texture, lightmap `_sl.png`, empty squares, LOD.

### Review: 2026-10-30, orchestrator (attempt 2)

- **Oracle:** PASS, re-run: native asset test ok; wasm parity `bun test src` 6 pass, 0 fail; `PASS terrain-view e2e:
world_1 terrain rendered by WebGPUBackend from WebAssembly heights 0..3360, 577832 terrain pixels, console empty`
  (agent-browser); `rust-gate negative packages/terrain` 9/9. Screenshot `work/t-014/world_1-webgpu.png` checked:
  heightfield and two-material blend render. Detail texture, lightmap and V orientation are `HYPOTHESIS`/follow-up.
