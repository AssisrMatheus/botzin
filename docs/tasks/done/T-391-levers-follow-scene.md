# T-391: Levers follow the scene

- **Goal:** G1
- **Agent:** re-analyst (Sonnet, scope-only worktree; owner method 2026-11-18); validator: re-architect
- **Oracle:** a unit test of bind on activate and unbind on dispose with a fake registry; `bun run e2e/run.ts --mode levers` PASS (bundle grep included: no registry in production).
- **Attempts:** 1/3
- **Depends on:** T-379.
- **Parent:** T-370

## Objective

Levers follow the scene.

## Done when

- [x] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [x] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [x] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [x] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370p"; owner answers and
orchestrator defaults in [T-370](../open/T-370-match-scene.md)):

- **Creates:** `scenes/match/match-params.ts` (Q1 on the name) listing the groups the match binds; the engine owns the
  registry in debug builds and the match binds its groups at `activate`, unbinds through its disposer (scene-levers.md);
  `debug/levers.ts` `installLevers` keeps only engine groups. Group names unchanged.
- **Depends on:** T-379.
- **Oracle:** a unit test of bind on activate and unbind on dispose with a fake registry; `bun run e2e/run.ts --mode
levers` PASS (bundle grep included: no registry in production).

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log

### Attempt 1 (re-analyst worker, 2026-11-18)

- **Did:** `scenes/match/match-params.ts` (`bindMatchLevers`, `MATCH_LEVER_GROUPS`); `engine/lever-cell.ts` (the shared
  `cell` binding); `engine/engine.ts` `EngineDebug.levers?: EngineLevers`; `scenes/match/scene.ts` `withLevers` (bind at
  `activate`, unbinders on `context.disposer`); `debug/levers.ts` `installLevers` is now sync, binds only the `test`
  group and returns `levers` (binder) and `ready()` (applies `?levers=`, mounts the panel after the scene activated);
  `shell/Game.tsx` installs the registry before the engine and calls `ready()` after the scene is ready.
  `renderer/match-engine.ts` needed no edit (it never held the registry).
- **Test:** `scenes/match/match-params.test.ts` (rules 1 to 5 and a source check for rule 6) with a real registry over
  the engine's `test` group.
- **Result:** unit tests 513 PASS, typecheck and lint PASS; real GPU `--mode levers` PASS (bundle grep 0 hits), `--mode restart --reload` PASS, `--only dev:match` PASS (`work/t391/runs/`).
- **Open:** after a scene reload the Inspector panel keeps the first load's rows (`HYPOTHESIS`); the console and `?levers=` see the rebound groups.

### Validation 1: 2026-11-18, re-architect (batch validator, wave 1)

- **Verdict:** FAIL on test strength, mutants 13/22 (equivalent L03, L09; browser-pinned L16, L17, L23; survivors L12 to L15: nothing checked which params key a lever writes). Bindings unchanged from `35ef19f`; production bundle grep 0 hits. Findings: `work/par/val-w1/findings.md`; fixed oracle: `work/t391/oracle/`.

### Attempt 1, fixes after Validation 1: 2026-11-18, re-analyst

Tests only, in `scenes/match/match-params.test.ts`. L12, L13, L14, L15 (finding 11): one `setMany` over every match lever
sets each to a value different from both its params key and its reading, then every `<group>Params[<key>]` must equal the
value written (60 levers; params restored afterwards). Finding 12, L03 (also killed): the body's `activate` logs
`groupsOf(registry)`, and the test expects every match group bound at that moment. All five KILLED.

### Validation 2: 2026-11-18, re-architect (batch validator, wave 1, last pass)

- **Verdict:** PASS, mutants 19/22 (equivalent L09; L17 and L23 pinned by the browser record `t391-levers`); a lever bound to the wrong params key now fails (`work/t391/oracle/run-2.log`).
