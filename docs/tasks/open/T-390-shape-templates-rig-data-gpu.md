# T-390: Shape templates and rig data in the GPU content cache

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `gpu-cache.test.ts` additions (two acquires build once; release at zero keeps the entry; flush frees); a debug-seam counter of template builds: match → match reload builds the bot template once; after the reload and a cache flush, `renderer.info.memory` and the uniform groups equal the first load's (engine-and-scene.md "Disposal", strict from here); `--mode restart`.
- **Attempts:** 0/3
- **Depends on:** T-382, T-383, T-369 closed.
- **Parent:** T-370

## Objective

the T-369 deferral: bot, item and weapon templates (with `rig-data.ts`) are built once per shape by builders from `render-kit/shapes/`, held in `engine/assets/gpu-cache.ts`, leased by the match, kept across scene swaps.

## Done when

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370o"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Goal:** the T-369 deferral: bot, item and weapon templates (with `rig-data.ts`) are built once per shape by builders
  from `render-kit/shapes/`, held in `engine/assets/gpu-cache.ts`, leased by the match, kept across scene swaps.
- **Depends on:** T-382, T-383, T-369 closed.
- **Oracle:** `gpu-cache.test.ts` additions (two acquires build once; release at zero keeps the entry; flush frees);
  a debug-seam counter of template builds: match → match reload builds the bot template once; after the reload and a
  cache flush, `renderer.info.memory` and the uniform groups equal the first load's (engine-and-scene.md "Disposal",
  strict from here); `--mode restart`.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

- **From T-379 (Validation 1):** a match loaded again through `loadScene` leaves GPU resources on the engine's device
  that the match's `dispose` never released, because disposing the renderer used to free them: about 9 textures and 3
  geometries per reload (the dirigible, the foliage, the checkpoint among them). `e2e/run.ts --mode restart --reload`
  prints the renderer's memory counters without gating them; this task makes them strict (every template in the GPU
  cache or released by its scene) and moves those keys into the gated set (`e2e/mvp.ts` `SCENE_OWNED`).

## Questions

## Attempt log
