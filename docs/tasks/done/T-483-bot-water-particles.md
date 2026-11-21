# T-483: Modern bot splashes and wading spray

- **Goal:** G1
- **Agent:** re-analyst, with independent re-architect validation
- **Oracle:** At a fixed gameplay camera, compare a bot entering water, moving through shallows for several steps, then stopping. Inspect the entry silhouette, the height and direction of the walking spray, its fade, and the visibility of the existing ripples. Exercise the normal match path. Check Classic routing, unrelated effects, emitter bounds and cleanup with focused tests and a real-GPU capture.
- **Attempts:** 1/3

## Objective

Make bot contact with water readable at gameplay scale through distinct entry and walking particles.

## Done when

- [x] The entry burst and repeated walking spray read differently in normal match footage. The effect clears when the bot stops.
- [x] Existing ripple behavior and Classic particle routing are preserved.
- [x] The renderer has a bounded particle budget and releases its resources.
- [x] The research records which earlier rendering references informed the change.
- [x] An independent validator verifies the matched captures, focused tests and effect lifetime.

## Notes / evidence

Use the prior shoreline and particle reference work, including the Warcraft GPU captures. Store visual evidence in `work/water-particles/`. The implementation worker owns particle code, focused tests and the governing specification. The capture worker owns the reproducible gameplay comparison.

## Attempt log

- 2026-11-21. Dispatched reference research, gameplay capture and implementation from `1037d37a`.

### Validation (2026-11-21, Codex re-architect) — PASS

- **Oracle.** On the working tree based on `e647746e`, `work/runs/e647746e-a3e7a6ca157f6b4b/t483-game-water-unit.result` records 38 passes across five files. On the same key the citation check reported `PASS doc-links check: 6870 citations in 1376 files, 412 Covers entries, 0 broken`.
- **Frames.** Reused the RTX 3070 Swamp captures under `work/water-particles/`. Viewed the final comparison sheet, `before-high/frame-012.png` and native `after-final-matched/` frames 012, 022, 054 and 094. The entry fan reaches the bot’s upper body with gaps between drops. Each footfall puts a small pale fleck at the waterline. The expanding entry ring remains visible through the early strides. The stationary bot has clear water around it.
- **Lifetime.** Compared the two raw traces. All 108 samples match on tick, pose, animation cycle, phase and liquid clock within the declared tolerance. Both stamp the ripple field once at sample 009. The candidate has zero active particles between strides at samples 029–032 and 041, and throughout the idle tail from 073. For reproduction use the final driver `capture-fixed-input.ts`, which filters host pointer movement and asserts High particle quality.
- **Routing and cleanup.** Followed the normal match scene from the particle-quality setting through the water crossing and foot triggers to the existing capped WASM layers. Classic retains the continuous foam path. Hazard and mixed missions bypass the new shape and emission paths. The five named player layers reuse their existing buffers, bypass the extra ember pool, and retain reset and disposal. The quality test restores the Classic color and position nodes across all four Modern levels. The legacy Modern preset URL alone leaves particle quality at Classic.
- **Citations.** Checked the original emitter assignments, downward-entry parameters and footprint offset in `base/server/player.cs:295–478,631–648`. The offsets agree with the existing footprint placement. The research identifies the Warcraft RenderDoc pass as evidence for transparent-effect compositing. The droplet art and pulse timing are Modern choices.
- **Scope.** The captures predate the integration. Their fixed camera, single active turn and Swamp location exercise neither the changed turn transitions nor the Greenland panel lights. Reused them for the visual verdict and reran the focused tests on the integrated tree.
