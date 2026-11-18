# T-381: Net session and the match state

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `state.test.ts` additions (waiting → playing → left; failed while waiting; `over` clears the record; no record for a local room); `net-session.test.ts` with a fake link and session; `bun run e2e/run.ts --mode relay` (one two-browser match) PASS; `e2e/versions.ts` record cases PASS.
- **Attempts:** 0/3
- **Depends on:** T-380.
- **Parent:** T-370

## Objective

Net session and the match state.

## Done when

- [ ] The active-match record is cleared when a networked match stops (desync, sim error) and when it is over, each by a test that fails without its clear (T-366 mutants #184, #185, #187, `work/t366-a5/equivalence.md`)
- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370f"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Creates:** `scenes/match/net/net-session.ts` (`joined`, `received`, `left`, the pump, link setup, `publishNet`,
  lines 1200-1207, 1425-1451, 2460-2669); the reducer of T-378 drives net status, the active-match record and
  `stop` (the `recordActive` and `netStatus` lets go); effects run by the scene's runner (state.md "Effects").
- **Stays:** the pump on `setInterval(PUMP_MS)` (net I/O, not presentation; Q15).
- **Depends on:** T-380.
- **Oracle:** `state.test.ts` additions (waiting → playing → left; failed while waiting; `over` clears the record;
  no record for a local room); `net-session.test.ts` with a fake link and session; `bun run e2e/run.ts --mode relay`
  (one two-browser match) PASS; `e2e/versions.ts` record cases PASS.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log
