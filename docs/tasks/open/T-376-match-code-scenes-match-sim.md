# T-376: Match code into `scenes/match/` (sim, net, camera rig, HUD wiring) and the match scene spec

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `tsc` and ESLint clean over `apps/game`; `bun test apps/game/src/scenes/match` PASS with the same test count as before the move (record both counts); `bun run e2e/run.ts --only dev:match` PASS; doc-links PASS.
- **Attempts:** 0/3
- **Depends on:** T-368 (done); nothing new (T-369 may be open: no file it writes moves here)
- **Parent:** T-370

## Objective

the match's non-renderer files sit where file-layout.md puts them; imports rewritten; nothing else.

## Done when

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370a"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Goal:** the match's non-renderer files sit where file-layout.md puts them; imports rewritten; nothing else.
- **Moves** (with tests):
  - `match/{sim-wasm,fixed-loop,frame-reader,match-driver,input-block,input-source,tick-inputs,shape-blob,match-setup,scripted-inputs,scripted-aim}.ts`
    and `sim-wasm-cast.test.ts`, `sim-wasm-lightning.test.ts`, `trajectory-flight.test.ts`, `scripted-aim-flight.test.ts`
    → `scenes/match/sim/`.
  - `match/{net-driver,net-link,room,chat-net}.ts`, `net/select-transport.ts` (+ `endpoints.test.ts`) →
    `scenes/match/net/`.
  - `match/camera-rig.ts` → `scenes/match/camera-rig.ts`.
  - `match/{hud-wiring,hud-feeds,match-hud,match-hud-feed,kill-lines,controls}.ts` → `scenes/match/`.
  - `audio/{audio-table,ambient-table}.ts` → `scenes/match/data/`.
- **Stays:** `match/{bot-count,difficulty,items,scenario,scenario-load}.ts` (the shell imports them; T-378),
  `match/interpolation.ts` (audio and effects kits import it; placed in T-386/l), `renderer/image-animation.ts`
  (`render-kit/animation/` imports `renderer/bot-animator.ts`, which imports it: moving it into `scenes/` now would make
  the kit reach a scene; T-383). `effects/singlecannon-effects.ts` imports `camera-rig.ts` for the `RayCast` type: move
  that type to `render-kit/` (it is a kit contract) in this child, or leave a type-only import until T-386.
- **Spec:** write the match scene spec skeleton (Q1: where) with a `Covers` for `scenes/match/`; update `shell.md`
  Covers (`match/sim-wasm.ts` path).
- **Depends on:** nothing new (T-369 may be open: no file it writes moves here).
- **Oracle:** `tsc` and ESLint clean over `apps/game`; `bun test apps/game/src/scenes/match` PASS with the same test
  count as before the move (record both counts); `bun run e2e/run.ts --only dev:match` PASS; doc-links PASS.
- **Allocation sites:** none.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log
