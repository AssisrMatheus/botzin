# T-389: World and boot

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `--only dev:kit` (kit parity), `--only dev:materials`, `--mode map-world_3` (water, kelp, movies); Classic `--rows` for one world_1 row and one iceland row; allocation oracle (`draw` sites of P4 gone).
- **Attempts:** 0/3
- **Depends on:** T-379.
- **Parent:** T-370

## Objective

World and boot.

## Done when

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370n"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Creates:** `scenes/match/world.ts` (lines 477-691, 812-827, 2095-2152 and the world part of `draw`: stack,
  projected shadows, map world, replicas, scenery, precipitation, mission wall, scene objects, foliage, Modern switch,
  tone grade) and `scenes/match/sim/sim-files.ts` (386-476: content, sim, terrain, shapes fetches). Places
  `renderer/{match-scene-objects,match-replicas,map-scenery,foliage*,precipitation,projected-shadow*,underwater-filter,water,water-*,sun-flare*,world-emitters,world-effects,world-scene-objects,movie-pose,replicated-shapes,smoke-trail,translucent-order*}.ts`
  (Q9; `water.ts` itself named by T-377's Validation 1: `render-kit/world/environment.ts` imports it and the
  `water-*` modules until this child places them). `parseDevFogStart` to `scenes/match/` or `debug/` (T-368 note).
- **Fixes:** **P4**: `statics.update` takes the detail height through the `WORLD_*` cells; `projectedShadows.update`
  takes milliseconds in a cell, not `clock.seconds * 1000`.
- **Depends on:** T-379.
- **Oracle:** `--only dev:kit` (kit parity), `--only dev:materials`, `--mode map-world_3` (water, kelp, movies);
  Classic `--rows` for one world_1 row and one iceland row; allocation oracle (`draw` sites of P4 gone).
- **Allocation sites:** P4.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

**Batch boundary B3: after this child, all four suites on one key, `--mode restart`, the allocation oracle.**

## Questions

## Attempt log
