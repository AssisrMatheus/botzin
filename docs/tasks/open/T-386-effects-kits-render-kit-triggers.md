# T-386: Effects: kits to the render kit, triggers to the scene

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** every moved test PASS with the same count; `render-kit/effects/` imports nothing from `scenes/` (lint zone); `--only dev:effects`, `--mode map-swamp` (lightning, one map); allocation oracle (no new site; T-328 tails unchanged).
- **Attempts:** 0/3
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
