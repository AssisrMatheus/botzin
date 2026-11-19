# T-384: Pools for projectile and item views

- **Goal:** G1
- **Agent:** re-analyst (Sonnet, scope-only worktree; owner method 2026-11-18); validator: re-architect
- **Oracle:** `object-pool.test.ts` (most recent first, aliasing throws, `maxRetained`, dispose frees idle and out, a stale handle misses); `--only dev:effects`, `--mode restart` (pool sizes back to baseline), allocation oracle (the `SINGLE/LATE createShapeView` line at a projectile spawn, T-368 Validation 2, gone).
- **Attempts:** 2/3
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

### Attempt 1: re-analyst (Sonnet), 2026-11-18, worktree `work/wt/t384/` on `fe97f90`

- **Done.** `render-kit/pools/object-pool.ts` (`createPool({create, reset, dispose, maxRetained, size, name, log})`; handles = 20-bit
  index plus 10-bit generation as a small integer; `reset` runs on release, once, and not on a new object, on acquire or on an object disposed beyond `maxRetained` (pools.md; the coordinator corrected rules.md rule 1 to this); most recent first; idle and vacant stacks in `Int32Array`s so a release allocates nothing; growth logged once;
  dispose frees idle and out once) with `object-pool.test.ts` and `kit-imports.test.ts` (zone). `scenes/match/driver.ts`: a
  projectile pool (holders wearing the ball), a shape pool (empty holders for the effects' shape, size 0 without effects) and an
  item pool, built at `create` with `peaks` (`scenes/match/data/in-flight-data.ts`: items `fieldItems.maxItems`, `$Game::MaxItems`
  4, `game.cs:6`; projectiles the largest `numProjectiles` of the weapons, 1 in the shipped content, `HYPOTHESIS` volley in
  flight together; 0 when absent, growth then logs), `maxRetained` = size, `driver.pools()`, released by `clear` and
  `dispose`. `renderer/match-engine.ts`: two lines in the driver's construction (`log`, `peaks`) plus one import.
- **Existing helper.** No pool-like helper fits: the effects' `projectileVisuals` (`POOLS.projectiles` 4, `acquireProjectile`)
  holds the effects' shape, not the entity holder, and stays as is; the shadow slots are the projected-shadow module's. Neither
  migrated (a migration would touch `effects/` and `world/`, other workers' regions); named for a later task.
- **Design note.** A first version removed the ball from a pooled holder at an effects spawn; the allocation run showed
  `holder.remove` as a new SINGLE site, and a pooled `acquire` returning a handle above 2^30 as another (heap number). Both
  were removed: separate shape pool, small-integer handles, typed stacks.
- **Checks (real GPU, nvidia/ampere, records in `work/t384/runs/`, keys `fe97f90-ebe2ea5edaead849` (allocation, before the reset move) and `fe97f90-f45ac01f8fff2579` (restart, effects, match, after it)):** `object-pool.test.ts` and
  `driver.test.ts` PASS (73 tests); `tsc --noEmit` 0 errors; eslint clean on touched files; `--only dev:effects` PASS;
  `--only dev:match` PASS; `--mode restart` PASS; `--mode allocation` FAIL as the baseline does (the open app-wide gate, 119
  unaccepted sites vs T-383's 143), with the `SINGLE/LATE createShapeView` line gone and no site in `object-pool.ts` or
  `in-flight-data.ts`; the only `driver.ts` sites are `stepEntity` (the baseline's, 25 to 37 B/frame, sampling spread).
  Earlier runs on this tree showed one-sample SINGLE sites in `driver.ts` (`scene.add`, `removeFromParent`, `place`) that came
  and went between runs of the same code (sampling noise, 0.9 B/frame, one sample each).
- **Rule-1 mutants redone after the correction:** no reset on release, reset on acquire instead of release, reset twice, reset also beyond `maxRetained`, oldest-first: all killed.
- **Mutants tried (`work/t384/mutate.py`, 39, all killed but one):** oldest-first acquire, no reset, always create, generation
  ignored, out flag ignored, generation not bumped, `maxRetained` `>=`/`>`/ignored, growth logged every time/never/early, dispose
  skips out objects, no refusal after dispose, retire limit, vacant slot not reused, no prebuild, no give back on drop/clear,
  pools not disposed (each), pool size 0 (each), `maxRetained` removed (each), reset steps removed (visible, position, rotation,
  ball flags, item clear), shape pool unused, ball always, fog origin and item flag missing, peaks key wrong/min. Survivor:
  "dispose twice" (the guard is redundant: `free` leaves the slot empty, so a second dispose frees nothing; equivalent).
- **Specs to update with the code (patches under `work/t384/docs/`):** `pools.md` (add `## Covers`, handles, reset, the match's
  pools), `render-kit.md` (Covers `render-kit/pools/`, appeared and disappeared), `scenes/match.md` ("The driver"; its Covers
  already lists `driver.ts`, `match-engine.ts` and the `scenes/match/` directory). `file-layout.md` needs no row.
- **Glossary:** none new.
- **Rule 1 (orchestrator):** the rule list first said `reset` runs on acquire; pools.md says on release and outranks it, so the rule was corrected and the pool resets on release.
- **Merged (orchestrator):** over T-385 and T-388 (`553e97e`): two overlaps (the driver's `plates` argument now `hud.plates`; an import).

### Validation 1 (re-architect, 2026-11-18) and fix pass 1 (validation V1 survivors D11, D22, E01, E02, E03)

- **Validation 1:** FAIL, mutants 45/55 (equivalent P10, P24, D18, D19, D24); survivors D11, D22, E01-E03, all test gaps (`work/t384/oracle/run-1/`, findings `work/t384fix/findings.md`).

Tests only. D11: driver.test.ts "with the effects the shape pool is built with the pool". D22: item-reuse test counts the
dressing mesh's `dispose` event. E01-E03: `renderer/match-engine.wiring.test.ts` (source-order, pool lines only). Cosmetic: the
pools `kit-imports.test.ts` header says "pools folder". Mutants KILLED by hand: D11, D22, E01, E02, E03.

- Merged by the orchestrator on top of T-387 (`152fc8d`); second pass in batch validation V2 with T-387.

### Validation 2 (re-architect V2, 2026-11-18, stopped by the owner's pause before its verdict)

- The fixed oracle of pass 1 reran unchanged on a pinned root at `66f6d6c`: 50 KILLED, 5 survivors all on the
  equivalent list (P10, P24, D18, D19, D24), `PASS mutate: every survivor is on the equivalent list`
  (`work/t384/oracle/run-2.log`). The validator's diff review and verdict line were not written; the next session
  reruns V2 for its verdict (the mutant result can be reused on the same pinned commit).

### Validation 2 verdict (re-architect V2 resumed, 2026-11-18, session 8)

- **PASS.** Mutants 50/55, the five survivors equivalent (P10, P24, D18, D19, D24; reasons in
  `work/t384/oracle/equivalent.md`, still true at `66f6d6c`). Diff review of `66f6d6c`: no finding.
