# T-389: World and boot

- **Goal:** G1
- **Agent:** re-analyst (Sonnet, scope-only worktree; owner method 2026-11-18); validator: re-architect
- **Oracle:** `--only dev:kit` (kit parity), `--only dev:materials`, `--mode map-world_3` (water, kelp, movies); Classic `--rows` for one world_1 row and one iceland row; allocation oracle (`draw` sites of P4 gone).
- **Attempts:** 1/3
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

### Attempt 1: 2026-11-18, re-analyst (Sonnet), worktree work/wt/t389

- **Tried:** (a) moved the listed `renderer/` files with their tests (water, foliage -> `render-kit/world/`; smoke-trail,
  translucent-order -> `render-kit/effects/`; the match-only rest -> `scenes/match/world/`), import paths and the
  allocation-site reason text rewritten; (b) `scenes/match/sim/sim-files.ts` (named `SimFileError` per part, each route
  fetched once, terrain module fetched once); (c) `scenes/match/world.ts` (`createMatchWorld`: build order, one disposer,
  part-way failure release, Modern switch, tone grade, planted leak, the world part of `draw` as `update`/`syncFilter`/`finish`,
  `readWorldSwitches`); (d) P4: `WORLD_*` cells moved to `render-kit/world/world-view-cells.ts` plus `WORLD_CLOCK_MS`;
  `statics.update(camera, width, view)` and `projectedShadows.update(camera, view)` read them. Tests: `sim-files.test.ts`
  (17), `world.test.ts` (29), a clock-cell test in `projected-shadow-view.test.ts`, static-view tests on the view cells.
- **Oracle:** see the run records copied to `work/t389/runs/` (kit, materials, map-world_3, Classic rows 1 and 8, mission-audio
  as the iceland row, allocation). All PASS on the real GPU on one key `35ef19f-41db48607d5e77fd`, except `--mode allocation`, which fails only on the app-wide gate (T-400): the `draw` and `sceneView` sites of `match-engine.ts` are gone and no site is in `world.ts` or `sim-files.ts`.
- **Learned:** `parseDevFogStart` no longer exists (T-379). No Classic row boots iceland: `--mode mission-audio` is the
  iceland boot check. Kit tests importing `scenes/` were split (`mission-wall-eye.test.ts`, `world-effects.test.ts`) so the zone holds.
  `loadTerrainData` fetched `/terrain.wasm` twice and the map's `.ter` twice; the new loader fetches each once.
  Two body lines move with the world: `const clock` declaration up before `createMatchWorld` (T-380 region), and
  `debug/levers.ts` imports `sun-flare-params.ts` from its new path (T-391 region).
- **Next:** orchestrator applies the docs patches in `work/t389/docs/`; T-400 owns the app-wide allocation gate.
