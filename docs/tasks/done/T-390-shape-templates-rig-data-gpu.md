# T-390: Shape templates and rig data in the GPU content cache

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `gpu-cache.test.ts` additions (two acquires build once; release at zero keeps the entry; flush frees); a debug-seam counter of template builds: match → match reload builds the bot template once; after the reload and a cache flush, `renderer.info.memory` and the uniform groups equal the first load's (engine-and-scene.md "Disposal", strict from here); `--mode restart`.
- **Attempts:** 1/3 (rules `work/t390/oracle/rules.md`)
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

### Attempt 1 (worker, 2026-11-18): READY FOR VALIDATION

**Design.** The GPU content cache (`engine/assets/gpu-cache.ts`) gains `acquireAsync` (callers of one id in flight share one
load and hold a lease when it lands; a failed load leaves nothing; a load landing after `dispose` is freed and rejects) and
`builds()`. The engine creates one cache (`gpuBudgetBytes` option, 256 MiB default `HYPOTHESIS`), puts it on
`EngineContext.gpu`, disposes it after the scene and before the loop, and exposes `window.botzin.gpu` (`builds`, `bytes`,
`entries`, `flush`) in debug sessions (`Game.tsx` carries it onto the handle). The seam shape of `match-seam.ts` is unchanged
(the counters are the engine's own seam, not a `match` key).

**Lighting (rule 5).** A template used to be prepared with the scene's lighting (`ShapeMaterial` keeps the `SceneLighting`), so a
cached one would have carried scene 1's lighting into scene 2. Fix: the cache holds only the lighting-free **source**
(`render-kit/shapes/shape-source.ts`: loaded glTF, details dropped, loader materials, sequence table, rig data of
`rig-data.ts`, bytes counted from attributes, texture uploads and rig arrays). `loadBotModel`, `loadWeaponModel` and
`loadItemModel` (now `(url, ktx, lighting, cache, load?)`) lease the source, clone it and `convertNodeMaterials` the clone with
the scene's lighting; `dispose` frees those scene materials and gives the lease back once. The cached materials are never edited
(test: two scenes, two lightings, source stays `MeshStandardMaterial`). Materials are the same conversion as before, so frames
are the same; Classic was not re-run here (no golden touched, no rendering code changed besides who owns the conversion).

**Call sites in the body (`match-engine.ts`).** Item and weapon loaders moved into `scenes/match/shape-loaders.ts`
(`createShapeLoaders`, unit-tested with fake loader parts: cache, ktx and lighting reach each loader); the body's call to it and
its `gpu: context.gpu` into `createMatchWorld`, and `'gpu'` in `MatchContext`, are pinned by source-order tests in
`shape-loaders.test.ts` (shape of `render-scale-cap.test.ts`) until T-393. The bot template call is in `world.ts` and is covered
by `world.test.ts` (the fake `loadBotModel` records its 4th argument; the world's disposer gives the lease back).

**The leak was not in the three templates.** Baseline `--mode restart --reload` (HEAD, `runs/t390-restart-base.log`): textures
74 | 82 | 90 | 98, geometries 101 | 104 | 107 | 110, uniformBuffers 421 to 436, render objects for dirigible, foliage and
checkpoint growing 1 per reload (B2's "about 9 textures, 3 geometries" held: 8 and 3). Causes found and fixed, each with a test:
scene objects never freed the blimp, outdoor and actor models, nor the flare and smoke textures; the foliage mesh (geometry,
material) was never freed; decals never freed their 3 footprint textures; the trajectory aid never freed its 2 textures;
the projected shadow's supplied-bitmap texture (64x64) was never freed. Runs between: first gated run textures 74 | 80 | 86 | 92
(geometries, uniform groups, render objects, `gpu.builds` already equal), second 74 | 75 | 76 | 77 (4096 bytes: the shadow bitmap).
Final run: counters that differ from the first start: none.

**Harness.** `e2e/mvp.ts` `SCENE_OWNED` now gates attributes*, geometries, indexAttributes*, renderObjects., renderTargets,
textures, texturesSize, uniformBuffers*, uniformGroups. and `gpu.`; on `--reload` each reading is taken after
`window.botzin.gpu.flush()`; `programsSize` stays ungated on a reload. No golden, tolerance or oracle file edited
(`work/t390/oracle/rules.md` untouched).

**Checks (records copied to `work/t390/runs/`).**

- `--mode restart --reload`, baseline HEAD: PASS with growth recorded (`t390-restart-base.log`).
- `--mode restart --reload`, after: PASS, no counter differs over 3 reloads (`t390-restart-reload.log`, key 601a9d5-628eba185c7f9176).
- `--mode restart`, after: PASS (`t390-restart.log`).
- `--mode allocation`: baseline is T-387's HEAD run on the same key (`t387-allocation-base.log`, FAIL, 126 distinct failing sites by file:line);
  after (`t390-allocation-after.log`, FAIL, 138). Compared by site (`base.sites`, `after.sites`): no site in any file this task
  wrote (shape-*, gpu-cache, shape-loaders, decals, trajectory-aid, projected-shadow-view, match-scene-objects, engine) appears
  in either; the extra lines are sub-1 B/frame sampling noise in files untouched here (shell HUD, audio, frame-reader) and
  `match-engine.ts:496/497` (the baseline's 497/496 shifted by my import change). The one path difference
  (`map-world.ts:133` through `terrain-factory.ts`) is the worktree path prefix only.
- `bunx tsc --noEmit`, eslint on every changed file: clean. Full `bun test` in the worktree: 1922 pass, 1 fail
  (`loaded world_1 ... node materials`: `agent-browser` not on PATH in that test's environment) and 2 unhandled errors
  (`work/t-183/botzin.patch.exe` missing): environment, not this change. `doc-links check`: PASS.

**Mutants tried (hand-mutated, `work/t390/mutate.py`, log `work/t390/mutants.log`): 37, all KILLED.** M01 waiters not leased on
landing; M02 async build uncounted; M03 sync build uncounted; M04 dispose-while-loading kept; M05 failed load leaves loading
entry; M06 flush frees leased; M07 release below zero; M08 engine disposes cache after loop; M09 engine never disposes cache;
M10 budget option ignored; M11 context gpu is another cache; M12 seam flush a no-op; M13 scene lighting not applied; M14 lease
not released; M15 dispose not idempotent; M16 scene materials not freed; M17 template edits the cached scene; M18 source
dispose no-op; M19 bytes 0; M20 release not idempotent; M21 key not the url; M22 item loader without cache; M23 weapon
loader's lighting dropped; M24 body builds loaders over another cache; M25 body drops `gpu` from the world inputs; M26 world
loads bot without cache; M27 foliage not freed; M28 bot lease not given back; M29-M31 blimp, outdoor, actor model kept;
M32-M33 flare, smoke map kept; M34 decal textures kept; M35-M36 aid maps kept; M37 shadow supplied bitmap kept. Not unit-covered:
the `mvp.ts` gate keys (exercised by the `--reload` run, which failed on the leaks until they were fixed: a removed key would
only show when its counter regresses).

**Specs.** Patches in `work/t390/docs/docs/specs/`: engine-and-scene.md, asset-loading.md, render-kit.md, scenes/match.md; shell.md
and release/versions.md are `Spec-unchanged` (listed because their Covers name `Game.tsx` and `engine.ts`).
Also: `file-layout.md` already lists gpu-cache.ts; `tooling/index.md` unchanged (no tool touched).

**Open.** Cache key is the url until bundles (T-392, `HYPOTHESIS`). The replicas' and effects' shapes (checkpoint, foliage
models, SingleCannon shapes) are still built per scene and freed by their scene, not cached; the task named bot, item and weapon.

- **Merged by the orchestrator (2026-11-18)** on top of T-387: `engine.ts` disposes the GPU content cache, then the audio
  context, then the loop (engine-and-scene.md "Disposal"), pinned in `engine.test.ts`; `MatchContext` takes both `audio`
  and `gpu`. Doc patches applied to engine-and-scene.md, asset-loading.md, render-kit.md and match.md.

### Validation 1 verdict (re-architect V3, 2026-11-18, session 8)

- **FAIL, test gaps.** Mutants 60/66 on a pinned root at `e8c6b88` (`work/t390/oracle/run-v3-2.log`); C11 and C12
  out of scope (moved unchanged from `66f6d6c` `loadShape`, untested before and after). Survivors: D08 (the bot
  template's `dispose` can give no lease back; even the gated reload run misses it), D06 (the error path's release),
  A03 (the sync `acquire`'s lease on a cache hit), D03 (`'dynamic'` lighting kind). Diff review clean: body calls
  pinned, rule 5 holds against `66f6d6c`, no URL reads, no frame-path allocation, Covers present, doc-links PASS. The
  URL cache key meets rule 3's mechanics; the content-hash switch had no owner and is filed as T-401. Fix worker:
  Codex `t-390-fix` (tests only, with T-392's gap).

### Attempt 2 (Codex re-analyst, 2026-11-18): READY FOR VALIDATION

- Tests only: `shape-template.test.ts` pins bot disposal, lease return after clone failure, and dynamic `ShapeMaterial` for both scene lightings. `gpu-cache.test.ts` pins a synchronous hit taking its own lease and surviving a flush after one release. Specs unchanged; no production changes.
- Hand-applied and reverted D08, D06, D03, A03; each failed its named test. Logs: `work/t390fix/hand-t390-{D08,D06,D03,A03}.log`.
- Final-tree mutation oracle: D08, D06, D03, A03 KILLED; `work/t390fix/mutate-t390-f2.log` and `work/t390fix/mutate-t390-f2/results.txt`.
- Final-tree checks from `apps/game`: three touched test files 44 pass (`work/t390fix/tests-f2.log`); `bunx tsc --noEmit -p .` PASS (`work/t390fix/tsc-f2.log`); `bun lint --no-script` on the three files PASS (`work/t390fix/lint-f2.log`). No oracle, production, or golden changes. Open: none.

- Merged by the orchestrator (main loop); the 44 tests pass on the merged tree. Second pass: validator V4.

### Validation 2 verdict (re-architect V4, 2026-11-18, session 8)

- **PASS.** Mutants 64/66: C11, C12 out of scope (pass 1). A03, D03, D06, D08 killed by the fix tests. Pinned root `2a1dcfa`, fixed oracle rerun unchanged (`work/t390/oracle/run-2.log`). Full reply:
  `work/par/val-v4/verdict.md`.
