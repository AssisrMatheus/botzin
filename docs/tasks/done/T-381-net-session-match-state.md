# T-381: Net session and the match state

- **Goal:** G1
- **Agent:** re-analyst (Sonnet, scope-only worktree; owner method 2026-11-18); validator: re-architect
- **Oracle:** `state.test.ts` additions (waiting → playing → left; failed while waiting; `over` clears the record; no record for a local room); `net-session.test.ts` with a fake link and session; `bun run e2e/run.ts --mode relay` (one two-browser match) PASS; `e2e/versions.ts` record cases PASS.
- **Attempts:** 2/3
- **Depends on:** T-380.
- **Parent:** T-370

## Objective

Net session and the match state.

## Done when

- [x] The active-match record is cleared when a networked match stops (desync, sim error) and when it is over, each by a test that fails without its clear (T-366 mutants #184, #185, #187, `work/t366-a5/equivalence.md`)
- [x] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [x] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [x] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [x] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370f"; owner answers and
orchestrator defaults in [T-370](../open/T-370-match-scene.md)):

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

### Attempt 1 (re-analyst worker, 2026-11-18)

- Created `scenes/match/net/net-session.ts` (`createMatchNet`) and `net-session.test.ts` (25 tests, fake link, session, driver and timer); the reducer (`state.ts`) now drives the net status, the record and stop through the session's store and effect runner; `recordActive`, `netStatus`, `localClient`, `opponent`, `netLink`, `netDriver`, `netSession`, `joined`, `received`, `left`, the pump and `publishNet` are gone from `match-engine.ts`. `state.test.ts` gained 5 lifecycle and purity tests.
- Checks: relay PASS (runs/57825d0-84a7e314a56a56f9/t381-relay), dev:match PASS on a second run (runs/57825d0-5b3a6d6db46777ca; the first FAIL was a wall-clock tick check while three browser jobs ran together), versions: record cases 9-11 PASS; cases 1 and 1d FAIL "CDN root escapes work/" because the worktree's work/ is a link (environment, not code; rerun in the main tree).
- Not done as rule 8 words it: a failed link or version refusal sets `failed` but does not close the link, as the body always did (a later join must still start the match; reducer test "a join after a failed connection attempt"). Closing it would change behaviour.
- Follow-up (same attempt): rule 8 reworded to the body's behaviour; pinned by `net-session.test.ts` ("a failed connection ends in the failed state, leaves the link and the pump running, and a later join still starts the match"; the failed status with its reason is the gate's log line, the state holds `failed`).
- Hand mutants (39, each applied alone to `net-session.ts` or `state.ts`, both test files run, then reverted; sources diffed identical after): KILLED 36. Killed include: the three record clears (reducer clear removed, stop without clear, over without clear), local guard in `connect`, single start, dispose clears pump / closes link / frees session, second dispose, message dropped after a stop, effect queue not cleared, effects reversed, write and clear effects removed, join/useNet/useDriver/setLatest removed, pump halted, interval, delta clamp, first delta zero, restart at join, publish fields. Survivors first run: "over only when holding", "left needs playing", pump period 8 -> 9; each got a test (local/waiting over keeps phase playing; second leave tells the session once; PUMP_MS pinned to 8) and now dies.
- Three survivors left, all equivalent: `publishStats` local guard (no path reaches it with `local`: a local match never connects and the reducer emits no publish), the reducer's `roomId === null` join guard (a local match is `net: 'local'`, so the next check already returns), and a no-op replacement of mine in `stopped`.
- **Rule 8 (orchestrator):** the rule list first asked a failed link to close the link and stop the pump; the body keeps both running and a later join still starts the match, so the rule was reworded to that behaviour before validation (`work/t381/oracle/rules.md`).

### Validation 1: 2026-11-18, re-architect (batch validator, wave 2)

- **Verdict:** FAIL, mutants 50/53 (equivalent N18; survivors N13, N14: the body's two reports of a stop and of the match being over to the net session were reached by no test, T-366 #185 and #187). The order of effects matches the body at `0475bda`. Findings: `work/par/val-w2/findings.md`; fixed oracle: `work/t381/oracle/`.

### Attempt 1, fixes after Validation 1: 2026-11-18, re-analyst

- Finding 1 (N13, N14). The two reports moved from the body into the session: `net-session.ts` gains `observe()`, which
  reads the loop it holds (`NetLoop` now also picks `latest`): a loop failure dispatches `match/stopped` with its message
  (old `renderer/match-engine.ts` `showFailure`, `matchNet.dispatch({ message: error.message, type: 'match/stopped' })`),
  and a latest snapshot whose `hud.phase` is `over` runs the old `over()` (now a private function; the public `over` is
  gone). The body keeps two call sites: `showFailure` calls `matchNet.observe()` (was the `match/stopped` dispatch, same
  moment: `loop.fail` sets the failure before it calls `onFail`) and the frame calls `matchNet.observe()` where it had
  `if (drawn.hud.phase === 'over') { matchNet.over(); }`. The reducer already ignores a repeated stop of the same message
  and a second over, so each clear stays once. One difference: `observe` also dispatches `stopped` at the frame site
  when the loop has failed, and the `over` check now also runs in `showFailure`; both are no-ops in the reducer (the phase
  is already `stopped`, or `over` needs a held record and a `playing` phase).
- Tests (`net-session.test.ts`): the fixture's `fail` no longer dispatches; it only sets the loop's failure and calls
  `net.observe()` as the body's `onFail` does. New fixture handles `failLoop`, `showPhase`. "a stop by a sim error clears
  the record" (fake loop failure, observe twice: one clear, phase `stopped`, message kept), "the match being over clears
  the record once" (fake snapshot phase `over`), "a loop that is still running reports no stop and no end", the local
  and waiting cases now through `observe`.
- Kill evidence: deleting the `stopped` dispatch in `observe` (N13) fails 3 tests; deleting `over()` in `observe` (N14)
  fails "the match being over clears the record once..." (by hand, `work/par/w2fix/kill2.py`).
- Records: `work/par/w2fix/runs/` (relay, dev:match, restart; see the report).
- Spec (`docs/specs/game/scenes/match.md`, "The net session" > "Stops") replacement:
  "- **Stops.** The session reads the loop it holds (`observe`, called where the loop reports a failure and where a frame
  is drawn): a loop failure (a desync, a sim error) is dispatched as `match/stopped`, and a latest snapshot whose HUD phase
  is `over` as `match/over`; each clears the record the join wrote, once (T-366 mutants #184, #185, #187; N13, N14)."

### Validation 2: 2026-11-18, re-architect (batch validator, wave 2, last pass)

- **Verdict:** FAIL, mutants 52/55 (equivalent N18). N13 and N14 (the two lines inside `observe()`) now die, but the body's two `matchNet.observe()` calls are pinned by nothing (N55 `showFailure`, N56 the frame): no unit test reaches the body and no browser harness ends or stops a networked match. Second finding: `observe()` builds a `match/stopped` action on every frame after a failure (per-frame allocation in new code; the reducer discards it). The message and the repeats are otherwise exact no-ops. The validator's smallest fix: the session calls `observe()` itself (end of `pumpWork`, and after each of its own `fail(...)` calls), with a last-reported guard, and the body's two calls go; the one order change is that the record clear then follows `onFail`'s log line and `renderer/failed` event instead of preceding them. **Second pass failed: awaiting owner.**

### Attempt 2, fix after Validation 2: 2026-11-18, re-analyst

Scope: the validator's fix (owner decision 2026-11-18, order change accepted). Worktree `work/wt/t381fix/` at `c8c03a6`.

**What changed**

- `scenes/match/net/net-session.ts`: `observe` is private to the session. It runs at the end of `pumpWork` (after
  `advance` and the stats publish, inside the `driver === undefined || halted()` guard) and right after each of the
  session's four `fail(...)` calls (`joined` twice, `received`, `left`). It is no longer on the returned surface.
- It keeps `reported` (the last failure dispatched) and builds `{ message, type: 'match/stopped' }` only when
  `loop.failure() !== reported`, so a stopped match allocates nothing per pump run. `over()` is guarded by
  `selectHoldsRecord` (false once the phase is `over`) and dispatches the shared `OVER` constant: no allocation on the
  repeat path (unchanged).
- `renderer/match-engine.ts`: two lines of body removed and nothing else.
  - in `showFailure`: `matchNet.observe();` (with its two comment lines: "A stopped match (a desync, a sim error) cannot
    be rejoined..." and `// spec: docs/specs/release/versions.md#carrying-the-versions`).
  - in the frame: `matchNet.observe();` (with its comment "The match may be over: the session clears the device's
    record ..." and the blank line after it).
- Accepted order change: the record clear now follows the failure's log line and the `renderer/failed` bus event (the
  old body cleared before them).
- `net-session.test.ts`: the fixture's `fail` no longer calls `observe` (the session does), and `onAdvance` lets a
  test fail the loop inside `advance`. New or rewritten tests, all through fake timers and a fake loop: a failure in
  the pump's advance (record cleared once across three runs); a failure in `joined` (refused session, and a first
  snapshot that is an error; phase `stopped`); in `received` (cleared once, later runs add none); in `left` (cleared
  once); `match/stopped` dispatched once per distinct failure across pump runs (an error whose `message` getter
  counts reads: the session reads it only to build the action); a snapshot whose phase is over, seen by the pump,
  clears once; a halted pump reports nothing; a waiting match stays `playing`; a local match starts nothing.

**Mutants** (hand-applied, `bun test net-session.test.ts`, reverted each time; all KILLED)

- delete `observe()` after `fail` in `joined` (refused session): killed by "a failure in joined ...".
- delete `observe()` after `fail` in `joined` (first snapshot): killed by "a first snapshot that is an error ...".
- delete `observe()` in `received`: killed by "a snapshot error after a message ...".
- delete `observe()` in `left`: killed by "a session that fails on the peer leaving ...".
- delete `observe()` at the end of `pumpWork`: killed by "a failure during the pump advance ...", the once-per-failure
  test and "a snapshot whose phase is over ...".
- delete the `match/stopped` dispatch: killed (first-snapshot, desync, peer-leaving tests).
- delete the over report (`over();`): killed by "a snapshot whose phase is over ...".
- remove the `failed !== reported` guard: killed by the once-per-failure test (message read counted over pump runs).
- remove `reported = failed`: killed by the same test.

**Checks** (from `work/wt/t381fix/apps/game`): `bun test src --path-ignore-patterns='**/loaded-world.test.ts'` 1710 pass,
0 fail, 2 errors (the water tests that read `work/t-183/`); `bunx tsc --noEmit -p .` clean; eslint on the three files
clean. Browser records: `work/par/t381fix/runs/` (see the report).

### Closed: 2026-11-18, orchestrator (owner decision)

- The owner chose the validator's fix with its order change, closed on the orchestrator's check, with no third validator pass. Check: the fixed oracle re-anchored for the fixed source (`work/t381/oracle/mutants.close.json`: five mutants re-anchored; N55 and N56 dropped because the body's two calls no longer exist; seven added on the session's own `observe()` calls and its guard): **59/60 killed, the survivor N18 is the recorded equivalent** (`work/t381/oracle/run-4/`). Unit tests 1750 pass with only the known `loaded-world.test.ts` failure; real GPU relay, `dev:match` and the networked-record cases of `e2e/versions.ts` PASS (`work/par/t381fix/runs/`), relay again on the merged tree.
- Known difference, debug only: a halted pump reports nothing, so under the manual clock (a test knob) a networked match that ends is not reported by the pump; the opponent leaving still clears the record.
