# T-393: Warm-up hook, debug seam module, `match-engine.ts` deleted

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** the T-370 oracle: `test:e2e`, Classic, MVP, levers PASS on one key, each its own job on the real GPU; the allocation gate shows zero per-frame port allocation for T-370's sites (R8); `--mode restart` back to baseline; seam shape unchanged; doc-links PASS; `git grep match-engine apps/game` empty.
- **Attempts:** 0/3
- **Depends on:** every child above.
- **Parent:** T-370

## Objective

Warm-up hook, debug seam module, `match-engine.ts` deleted.

## Done when

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370r"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Creates:** `scenes/match/warm-up.ts` (2765-2845, Q7: called through the manager's `warmUp` option or from
  `create`), `scenes/match/debug-seam.ts` (2864-3555 and the GPU timing 2254-2303, dynamic import behind
  `DEBUG_BUILD`); `scenes/match/scene.ts` composes every module; `renderer/match-engine.ts` deleted; `Game.tsx`'s
  `MatchEngine` type import gone. Specs: the match scene spec, `render-kit.md`, `animation.md`, `audio.md`,
  `effects.md`, `camera-rigs.md`, `scene-levers.md`, `pools.md` Covers and statuses; `shell.md` Covers drops
  `match-engine.ts`; file-layout.md moves table marked done.
- **Depends on:** every child above.
- **Oracle:** the T-370 oracle: `test:e2e`, Classic, MVP, levers PASS on one key, each its own job on the real GPU;
  the allocation gate shows zero per-frame port allocation for T-370's sites (R8); `--mode restart` back to baseline;
  seam shape unchanged; doc-links PASS; `git grep match-engine apps/game` empty.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

**Batch boundary B4: this child closes the batch with the T-370 oracle.**

- **From T-385 (owner, 2026-11-18):** the match sets its render-scale cap at create only because the warm-up runs inside the body; when the warm-up moves to the manager, decide again between create and `activate` (owner Q10 says `activate`) and keep the sizes the warm-up renders at. The body's three uses of `scenes/match/render-scale-cap.ts` are pinned by a source-order test in `render-scale-cap.test.ts`; when the body is deleted, that wiring moves into the scene and is unit-tested there, and the source test goes.

- **From T-392 (worker, 2026-11-18):** the dev camera and dev pose parse code (`scenes/match/camera-rig.ts`,
  `scenes/match/driver.ts`) is still in the production bundle; only its markers are gated. Gate it behind
  `DEBUG_BUILD` with the debug seam, and extend T-392's production-exclusion test to it.

## Questions

- **B3 allocation (owner, 2026-11-18, session 8):** the body's remaining real-clock residue at B3 (192.5 B/frame:
  `driver.ts place` 145.0, `match-engine.ts frame` 25.9, `driver.ts stepEntity` 20.7, `createEntity` 0.9; manual
  clock `camera-rig.ts sample` 114.4) is T-400's. T-393's rule 8 checks only that no T-370-owned site grows and the
  scene adds no new site.

## Attempt log
