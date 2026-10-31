# T-092: Dev-mode e2e and loaded-world test time out waiting for the match

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `pnpm --filter @botzin/sim build && pnpm --filter @botzin/game test:e2e` prints `PASS game
e2e` (dev and preview) and `pnpm --filter @botzin/game test` passes, on a fresh sim build, with the cause named in
  the Attempt log (the change that introduced it, with file and line).
- **Attempts:** 1/3
- **Depends on:** —

## Objective

Since about 21:40 on 2026-10-30, the dev pass of the game e2e fails with "timed out waiting for the match to be ready"
and `loaded-world.test.ts` times out, while the preview pass is clean. Candidates touched in that window: T-090
(`apps/game/src/net/`, `.env.example`, e2e `run.ts`), T-087/T-089 (`astro.config.mjs`, renderer), T-005 (`packages/sim`,
`packages/game-schema`).

## Done when

- [ ] Cause found and fixed; e2e dev + preview and game tests pass

## Notes / evidence

Orchestrator re-run 2026-10-30 after a fresh `@botzin/sim` build: preview console and page errors empty; dev fails
after 3 attempts.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Cause:** T-090's signaling configuration validation in `apps/game/src/net/select-transport.ts:74` rejects an
  empty signaling list; `apps/game/src/renderer/match-engine.ts:165` called it unconditionally for the local
  hot-seat room. Before the fix, agent-browser showed the HUD error “Configure at least one secure signaling relay
  URL.”, no page errors and no match asset requests. Preview never enters the dev match branch. The rejection occurs
  before renderer asset loading and sim startup, excluding those candidates for this failure. A commit bisect was
  unavailable: this checkout has no commits. The local-room guard isolates the changed condition.
- **Tried:** plan transport only for hosted or joined rooms; retain the existing validation for networked rooms.
- **Oracle:** PASS `pnpm --filter @botzin/sim build && pnpm --filter @botzin/game test:e2e` (preview and dev);
  PASS `pnpm --filter @botzin/game test` (112 tests, including loaded-world).
- **Completion checks:** `pnpm lint` and `pnpm test` PASS; `pnpm typecheck` FAIL on concurrent T-005
  `tooling/trace-capture/src/evrec.rs:8` unresolved `stop_script` rustdoc link. The requested completion chain was
  interrupted during `pnpm format` because it writes outside the permitted scope; the changed source passes
  `prettier --check`.

## Closed (2026-10-30, orchestrator)

PASS on re-run: `test:e2e` `PASS game e2e` (dev and preview), `pnpm --filter @botzin/game test` 112 pass. Cause: T-090
required signaling configuration before any match started, including local hot-seat ones; fixed in
`apps/game/src/renderer/match-engine.ts` so transport is planned only for networked rooms.
