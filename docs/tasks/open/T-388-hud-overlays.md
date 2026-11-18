# T-388: HUD and overlays

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** moved tests PASS; `--only dev:match` (HUD checks), `--mode difficulty` (aid); Classic `--rows` of the HUD rows; allocation oracle.
- **Attempts:** 0/3
- **Depends on:** T-382.
- **Parent:** T-370

## Objective

HUD and overlays.

## Done when

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370m"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Creates:** `scenes/match/hud.ts`: labels, GUI font, nameplates and their field, wind arrow, radar, trajectory aid,
  `createHudWiring`, the HUD feed, chat gestures (lines 692-774, 1066-1097, 1208-1258, the aid upload in `onTick`, the
  overlay calls in `draw`). Places `renderer/{nameplate,nameplate-rules,gui-font,radar,radar-params,wind-arrow*,trajectory-aid*,world-labels}.ts`
  (Q9: `scenes/match/hud/` until a second scene draws them).
- **Depends on:** T-382.
- **Oracle:** moved tests PASS; `--only dev:match` (HUD checks), `--mode difficulty` (aid); Classic `--rows` of the HUD
  rows; allocation oracle.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log
