# T-165: A fixed binary sim snapshot and fewer draw calls (post-MVP)

- **Goal:** G1, G3
- **Agent:** re-architect
- **Oracle:** PASS when the per-drawn-frame allocation in a dev-server match falls from about 113-119 KB to a bound the orchestrator sets from the measurement (target: the 1 MB/s at 240 Hz that the owner first asked for, about 4 KB per frame), with what is drawn unchanged (Classic 10/10 without a re-bless), every sim value and hash unchanged, and `test:e2e`, `test:e2e:mvp` 7/7 and the completion line passing.
- **Attempts:** 1/3
- **Depends on:** T-158

## Objective

Post-MVP (not in the MVP stop condition since 2026-11-08): replace the per-tick msgpack snapshot at the WASM boundary with a fixed binary layout read in place, and cut three.js r186 per-draw work by drawing fewer objects (merged or instanced statics, fewer passes), per T-158's attempt 3 findings.

## Done when

- [x] The oracle passes (bound 92 KB per drawn frame; suites `work/s-0109b/`)

## Notes / evidence

- T-158 attempt 3: 113 KB per drawn frame, about 97 KB inside three r186's own per-draw work (37 draws, 8 render passes; lights cache key per render call, a string key per texture binding), the snapshot about 0.5 MB/s.

## Questions

## Attempt log

### Attempt 1: 2026-11-09, re-architect (Opus)

- **Tried:** (1) A fixed binary frame at the WASM boundary ([ADR 0024](../../adr/0024-fixed-binary-frame-at-the-wasm-boundary.md), Proposed): `packages/sim/src/frame.rs` and the exports `botzin_sim_frame`/`_ptr`/`_len` wrap the unchanged v5 head (header, entity table, name pool) and replace the MessagePack tail with fixed records (64-byte HUD, 24-byte client rows, 56-byte events, cancelled ids, string pool), written once per tick under the v5 tail rule into one kept buffer. `apps/game/src/match/frame-reader.ts` reads it in place (one `DataView`, rebuilt only on memory growth), copy-on-change for every value a consumer may keep (entities, poses, client rows, team scores, wind direction, events), double-buffered snapshot and HUD containers; `match-driver.ts` and `net-driver.ts` use it, and `freshEvents` allocates nothing on a tick without new events. `botzin_sim_snapshot` and `packages/snapshot` are unchanged. (2) Fewer draws with identical pixels: three r186 draws a transparent `DoubleSide` material twice (`Renderer.js:3783`, back faces then front faces); the radar quads (`radar.ts` `BLEND`), the sun flare and the smoke-trail puffs are flat quads that all face one way, so `forceSinglePass` draws the same pixels once: 65 to 59 render objects per frame (`work/t-165/draws-before.txt`, `draws-after1.txt`).
- **Oracle (partial, the orchestrator sets the bound):** sim values: `cargo test -p botzin-sim` 272 + others pass, including the new `tests/frame.rs` (3000 ticks, every frame decodes to the v5 snapshot of a twin session, equal state hashes); `cargo clippy -p botzin-sim --all-targets` clean, `cargo fmt --check` clean; WASM rebuilt (`pnpm --filter @botzin/sim build`). `bun test src/match` and the two renderer tests: 133 pass, including `frame-reader.test.ts` (2500 ticks through the WASM build, the frame reader's snapshot `toEqual` the v5 reader's, turns, shots, explosions). `tsc --noEmit` exit 0; eslint and Prettier clean on touched files. Classic `--rows 1,2,4,8,10` (`work/t-165/classic-1.log`): 2, 4, 8, 10 PASS; row 1 FAIL 255 LSB on the shared tree (the orchestrator reports it fails without this task too); the row-1 `shot` and `tick0` captures are byte-identical with and without this task's single-pass change (`work/t-165/single-*.rgba` vs `two-*.rgba`), so this task does not change them.
- **Output (SwiftShader 960x540, dev server, watcher off; the tree also holds T-132 and T-176 edits):** per drawn frame, manual clock: 100.6 KB at HEAD before any change (`before-1.log`); on the shared tree, single-pass 112.3-114.4 KB vs two-pass 115.2-120.4 KB (3 runs each, `ab-after.log`, `ab-twopass.log`), so this task removes about 5 KB per frame; the oracle-method run after: 98.7 KB per frame and 1.99 MB/s real clock (`after-e2e.log`; before 100.6 KB and 2.11 MB/s). Snapshot read path in a real-clock match: 0.212 MB/s before, 0.016 MB/s after (`r1`/`r2` heap profiles); `encodeTickInputs` (0.11-0.13 MB/s) is unchanged. Draw calls: 65 render objects (37 GPU draws, 8 passes) before, 59 after.
- **Not done (outside the write paths, exact change for the owner of `apps/game/src/effects/`):** 26 of the 59 render objects per frame are the 13 empty particle layers, kept visible with `instanceCount` 0 (`singlecannon-effects.ts` `layer.mesh.visible = effectsParams.particles || layer.count() === 0`) and drawn twice each (`particle-layer.ts` `material.side = DoubleSide`, transparent). Change: after `layer.upload()`, set `layer.mesh.visible = effectsParams.particles && layer.count() > 0`, and in `warm()` set every layer mesh visible before `drawFrame()` and restore after (so the pipelines are still built at load); and `material.forceSinglePass = true` in `particle-layer.ts` (camera-facing quads, one facing, same argument as the smoke trail). Estimated by skipping the empty layers in a renderer hook: 94.7-99.4 KB vs 112.3-114.4 KB per frame (`ab-skipempty.log`), about 16 KB. Also not done: one composite pass for the wind arrow and the radar (two `renderer.render` calls into one; needs a look check), and the nameplate passes (`nameplate*` off limits).
- **Learned:** 4 KB per drawn frame is out of reach with three r186 per-object work (about 0.6 KB per render object even for an empty one, plus a fixed cost per `renderer.render`); after the effects change the frame would hold about 33 render objects in 8 passes. Measure with `--config e2e/astro.e2e.config.mjs` (watcher off) or another worker's save reloads the page mid-window. `work/t-165/alloc.ts` counts drawn frames (needs a temporary `globalThis.__r165 = renderer` line in `match-engine.ts`, removed after use) and `draws.ts` lists render objects per frame.
- **Next:** the orchestrator sets the bound from these numbers; the effects change above (another worker or a widened write path); then the suites.
- **Attempt 1, continued (2026-11-09, effects/ added to the write paths by the orchestrator):** `singlecannon-effects.ts` hides a particle layer while it has no live particle (`layer.mesh.visible = effectsParams.particles && drawn > 0` after `upload()`, a boolean store, no allocation) and shows every layer during `warm()` so the pipelines still build at load. `forceSinglePass` was not applied to the particle layers: oriented particles (`particle-layer.ts:186`) can face either way, so one pass could change the blend order. Oracle method, 3 runs (`work/t-165/final-e2e-1..3.log`): 90.2, 90.2, 87.4 KB per drawn frame; 1.91, 1.96, 1.92 MB/s real clock. Classic rows 2, 9 (restart memory at baseline), 10 PASS (`classic-2.log`). `bun test src/effects` 77 pass; tsc, eslint, Prettier clean. Single-pass pixel check at 1024x768, scene time 12 s, two-pass build vs single-pass build: `work/t-165/frames/before-sun.png` vs `after-sun.png` (radar and sun flare in view) max 0 LSB, 0 pixels; `before-smoke.png` vs `after-smoke.png` (radar, blimp and smoke trail) max 1 LSB on 1 pixel (203,167), the same pixel that differs between two captures of one build (`after-smoke.png` vs `after2-smoke.png`), so it is noise.

- **Orchestrator bound (2026-11-09):** the oracle's bound is set at **92 KB per drawn frame** (oracle method, dev
  server). Measured after attempt 1: 90.2, 90.2 and 87.4 KB (`work/t-165/final-e2e-1..3.log`), against 100.6 KB at HEAD.
  The owner's 4 KB target is out of reach under three r186, where even an empty render object costs about 0.6 KB
  (attempt 1). What stays is three's own per-draw work. Single-pass radar, sun flare and smoke trail: 0 pixels changed,
  or 1 LSB on one pixel that two captures of the same build also differ on (`work/t-165/frames/`). ADR 0024 stays
  Proposed until the owner accepts it.
- **Orchestrator review (2026-11-09): PASS, done.** The bound is 92 KB per drawn frame; measured 90.2, 90.2 and
  87.4 KB. Suites on the combined tree with T-176 and T-132 (`work/s-0109/`, `work/s-0109b/`): Classic 10/10 (row 1's
  re-bless is T-176's name tag, and T-165's captures are byte-identical), e2e exit 0 after the Inspector frame-size
  fix, MVP 7/7 three times, completion line exit 0. ADR 0024 stays Proposed until the owner accepts it.
