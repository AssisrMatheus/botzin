# T-386: Effects: kits to the render kit, triggers to the scene

- **Goal:** G1
- **Agent:** re-analyst (Sonnet, scope-only worktree; owner method 2026-11-18); validator: re-architect
- **Oracle:** every moved test PASS with the same count; `render-kit/effects/` imports nothing from `scenes/` (lint zone); `--only dev:effects`, `--mode map-swamp` (lightning, one map); allocation oracle (no new site; T-328 tails unchanged).
- **Attempts:** 2/3
- **Depends on:** T-384.
- **Parent:** T-370

## Objective

Effects: kits to the render kit, triggers to the scene.

## Done when

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370k"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Moves:** `effects/{particle-layer,debris,splash,camera-shake,blow-up,decal-queue,effect-shapes,effect-clips,hypot,random,trail-emit?,water-volume,player-water}.ts`
  and `renderer/decals.ts` → `render-kit/effects/`; `effects/{explosion-director,datablocks,singlecannon-data,world-emitter-data,effects-params}.ts`
  → `scenes/match/data/` or `scenes/match/`; the parts of `singlecannon-effects.ts` and `footprints.ts` that read the
  snapshot and events (`onTick`) → `scenes/match/effects.ts`; `renderer/lightning.ts` bridge wiring and the ground ray
  (1276-1357) → `scenes/match/effects.ts`; `match/interpolation.ts` → `render-kit/` (Q9).
- **Scope (Q8):** the split only; the effect trigger queue of effects.md is T-394 (owner Q8), not this child.
- **Depends on:** T-384.
- **Oracle:** every moved test PASS with the same count; `render-kit/effects/` imports nothing from `scenes/` (lint
  zone); `--only dev:effects`, `--mode map-swamp` (lightning, one map); allocation oracle (no new site; T-328 tails
  unchanged).

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-18): READY FOR VALIDATION

- Moved (plain moves, same 112 tests): the twelve kits, `decals`, `footprints` (kit half), `interpolation` to `render-kit/effects/` and `render-kit/`; the match data to `scenes/match/data/` and `scenes/match/` (list in `work/t386/moves.txt`). `Vector`, `DebrisBlock`, `SplashBlock` moved to `render-kit/effects/effect-blocks.ts` so no kit imports `scenes/` (datablocks and director re-export them). Six kit tests that read the match's datablocks moved to `scenes/match/data/` (as T-389 did); `footprints.test.ts` split (4 kit tests; the steps and player.cs data tests to `effect-triggers.test.ts`). Test-relative `ROOT` depths fixed.
- New `scenes/match/effect-triggers.ts` (not `effects.ts`: that name is a pure reducer part by lint, `PURE_KINDS` in `eslint.config.mjs`, state.md#purity-by-file-name; the task named `effects.ts`, orchestrator to confirm the rename): `createCannonTriggers` (`onTick` cut from `singlecannon-effects.ts`), `createFootprintSteps` (the tracker part of `footprints.ts`), `createMatchLightning` (bridge wiring and ground ray cut from `match-engine.ts`), `createMatchEffects` (tick, advance, reset, dispose in the body's orders). `singlecannon-effects.ts` stays as the cannon's kit assembly in `scenes/match/` and delegates `onTick`/`reset` to the triggers through a `TriggerView` record. `match-engine.ts`: only the lightning block, the onTick/clearMatch/dispose/advance calls and the `lightning` seam entries changed. No trigger queue built.
- Path-keyed records: no effects entry in `e2e/allocation-sites.ts`; `e2e/hot-reload.ts` TOUCHED path; lever `source` string in `effects-params.ts` (group `effects`, keys unchanged); comment citations.
- Checks (real GPU, nvidia/ampere, run records in `work/t386/runs/`): `bun test` of the moved files and `effect-triggers.test.ts` PASS (34 tests; moved set 112 = 112 by the same grep); tsc clean; eslint on `src` and `e2e` clean; `dev:effects` PASS, `dev:match` PASS, `map-swamp` PASS, `restart` PASS. `--mode allocation` FAIL as the baseline does (T-328 tails: 130 vs 135 failing site lines). Per area (516 B units): effects+render-kit+scenes/match 66776 B/f before, 67064 after (+0.4%, noise); `game/effects` area empty now; sites in the new file: `effect-triggers.ts emitTrail` (the baseline's `singlecannon-effects.ts emitTrail`, relocated, 1.7 B/f) and `onTick` (one sample, 0.9 B/f, SINGLE/LATE).
- Unit run exit 1 only from two pre-existing `ENOENT work/t-183/botzin.patch.exe` suites (the exe is not in the worktree link).
- Mutants killed (hand-applied, test fails, reverted): 28 of 28 after two tests were added (survivors found and fixed: `flyingList.length = kept`, x-only wind change, `tracker.endTick()`, `rayUp`). List: weapon filter, water explosion swap, flyingList trim, wind x term, launch point, `emitting`, same-pose guard, control reset, control kind, anyInWater, trail lever, crossing splash, entering/leaving, ground compare, terrain depth, ray top, tick order, advance order, reset order, steps.reset, dispose order, rules loop, steps.onTick, G2 decal, endTick, foot side, ray up, skew limit, lift.
- **Name (orchestrator):** the task asked for `scenes/match/effects.ts`; lint treats a file of that name as a pure reducer file (state.md, purity by file name), so the module is `effect-triggers.ts` and the rule stands.
- **Merged (orchestrator):** over T-384, T-385 and T-388 (`d052207`): two import overlaps.

### Validation 1 (re-architect, 2026-11-18) and fix pass 1 (validation V1 survivors)

- **Validation 1:** FAIL, mutants 56/88 (equivalent T14; K06 not counted, it survives at `d052207`); 30 survivors, all test gaps or unpinned body calls (`work/t386/oracle/run-1/`, findings `work/t384fix/findings.md`).

Source change (finding 10 only): `match-engine.ts` cites `effect-triggers.ts`; the failed-start list registers
`matchEffects.dispose` before `sound.dispose`, so `fail` frees the sound first, then the effects, as the old body
(553e97e) did. New tests: `render-kit/effects/kit-imports.test.ts` (R01, R02); `renderer/match-engine.wiring.test.ts`
(B01-B14); `scenes/match/singlecannon-effects.wiring.test.ts` (C01-C04); `effect-triggers.test.ts` (T10, T12, T22, T25, S03,
S05, L12, M08, M12); `data/effects-params.test.ts` (V02). Mutants KILLED by hand: R01 R02 T10 T12 T22 T25 S03 S05 L12 M08 M12
C01 C02 C03 C04 V02 B01-B12 B14; B13 (find text gone with the reorder) killed with its equivalent edit
(`() => undefined` for the effects' disposer). Note: B13's find text no longer matches after the order fix.

- Merged by the orchestrator on top of T-387 (`152fc8d`); second pass in batch validation V2 with T-387.

### Validation 2 (re-architect V2, 2026-11-18, stopped by the owner's pause before its verdict)

- The fixed oracle of pass 1 reran on a pinned root at `66f6d6c` (B13 rewritten to the restored order): 86 KILLED,
  survivors K06 (not counted, survives at `d052207`) and T14 (equivalent), `PASS mutate: every survivor is on the
equivalent list` (`work/t386/oracle/run-2.log`). No verdict line yet; the next session reruns V2 for it.

### Validation 2 verdict (re-architect V2 resumed, 2026-11-18, session 8)

- **FAIL on test honesty only.** Mutants 86/88: T14 equivalent; K06 deferred as a gap that predates T-386
  (`git diff -M d052207 1cc010b`); B13 rewritten to the `66f6d6c` text and killed. Finding: the test at
  `renderer/match-engine.wiring.test.ts:94` is named "a failed start frees the effects before the sound is freed" but
  pins the reverse (the effects are registered first, so `fail` frees the sound first, as the old body did). Smallest
  fix: rename it "a failed start frees the sound before the effects (the effects are registered first)". That file is
  deleted by T-393, so the T-393 worker carries the corrected name into the scene test that replaces it.

### Validation 3 verdict (re-architect V5, 2026-11-18, session 8)

- **PASS.** The source-order test is gone; `scene.compose.test.ts` "a failed start > frees the sound before the effects
  (the effects are registered first), then the driver, the HUD and the world" kills V5-386-01 (order flipped) and
  V5-386-02 (effects release deleted). Reply: `work/par/val-v5/verdict.md`.
