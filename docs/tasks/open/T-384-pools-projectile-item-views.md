# T-384: Pools for projectile and item views

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `object-pool.test.ts` (most recent first, aliasing throws, `maxRetained`, dispose frees idle and out, a stale handle misses); `--only dev:effects`, `--mode restart` (pool sizes back to baseline), allocation oracle (the `SINGLE/LATE createShapeView` line at a projectile spawn, T-368 Validation 2, gone).
- **Attempts:** 0/3
- **Depends on:** T-382.
- **Parent:** T-370

## Objective

Pools for projectile and item views.

## Done when

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370i"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Creates:** `render-kit/pools/object-pool.ts` (`createPool({ create, reset, dispose, maxRetained })`, handles with
  generations, growth logged once; pools.md) and its test; the driver builds the projectile and item views from pools
  sized at `create` (the original's in-flight peak), acquiring on appear and releasing on disappear.
- **Depends on:** T-382.
- **Oracle:** `object-pool.test.ts` (most recent first, aliasing throws, `maxRetained`, dispose frees idle and out,
  a stale handle misses); `--only dev:effects`, `--mode restart` (pool sizes back to baseline), allocation oracle (the
  `SINGLE/LATE createShapeView` line at a projectile spawn, T-368 Validation 2, gone).

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log
