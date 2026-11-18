# T-378: Match params, `resolve`, `planAssets`, the scene state

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `resolve.test.ts` (valid input, malformed input, mismatched `client`/`assets` → `VersionMismatchError`, unknown map, bad room fragment), `plan-assets.test.ts`, `state.test.ts` (each case, the exhaustive default, the JSON round trip, scene-management.md "Tests"); `bun run e2e/run.ts --mode bots`, `--mode difficulty`, `--mode scenario` PASS (the params the singletons carried).
- **Attempts:** 0/3
- **Depends on:** T-376.
- **Parent:** T-370

## Objective

the plain-data contract of the match and its pure parts, unit-tested, before anything runs through them.

## Done when

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370c"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Goal:** the plain-data contract of the match and its pure parts, unit-tested, before anything runs through them.
- **Creates:** `scenes/params.ts` `match` entry (`versions`, `map`, `room`, `setup` incl. seed, bots per player,
  difficulty, items, scenario name; debug knobs `script`, `aim`, `idle`, `shots`, `lag`, `clock` as a `debug` field:
  Q6); `scenes/match/resolve.ts` (narrows `unknown`; room and transport plan; version checks: `dev` only, Q2);
  `scenes/match/plan-assets.ts` (pure; empty lanes while assets come from `/__dev/`, Q3); `scenes/match/state.ts`
  (phase, net status, failure message, versions; actions `match/opponentJoined`, `match/opponentLeft`,
  `match/stopped`, `match/over`, plus the shared `scene/*`; effects `writeActiveMatch`, `clearActiveMatch`,
  `publishNet`); `scenes/match/scene.ts` exporting `resolve` and `planAssets` only (not registered yet).
- **Changes:** `shell/Game.tsx` builds the match input from the URL (one parse function, tested) and passes it to
  `resolve`, then calls `createMatchEngine` with the resolved data instead of `MatchOptions`; the global
  `chooseBotsPerPlayer`/`chooseDifficulty`/`chooseItems` module singletons become fields read by `match-setup.ts` from
  params (the files move to `scenes/match/sim/` or `data/`). `params.ts` loses its two eslint-disable lines.
- **Stays:** everything at run time; `registry.ts` keeps its disable until T-379.
- **Depends on:** T-376.
- **Oracle:** `resolve.test.ts` (valid input, malformed input, mismatched `client`/`assets` →
  `VersionMismatchError`, unknown map, bad room fragment), `plan-assets.test.ts`, `state.test.ts` (each case, the
  exhaustive default, the JSON round trip, scene-management.md "Tests"); `bun run e2e/run.ts --mode bots`,
  `--mode difficulty`, `--mode scenario` PASS (the params the singletons carried).
- **Allocation sites:** none (action path only).

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log
