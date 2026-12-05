# T-555: Keep multiplayer matches running during seat loss

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** Rust resume tests, directory presence tests, browser session tests and the four-player Classic teams harness.
- **Attempts:** 2/3

## Objective

Keep the simulation advancing through loss or quit of any player. Transfer the host role while the round continues. Give the same profile 150 seconds to reclaim its seat.

## Done when

- Connected players continue confirming ticks while the missing seat's bots remain in play.
- A returning player catches up to the same round and can control their original seat.
- Expiry removes the player on one agreed tick and runs the normal victory checks.
- The validator accepts a ranked absence only with authenticated directory evidence, neutral controls during the gap and signed active inputs.
- Host transfer preserves the roster and the membership of the remaining players.

## Notes / evidence

CPU players continue running the same simulation rules. An absent human supplies neutral controls throughout the grace period. CPU tactics need no additional rule.

## Attempt log

The main session implemented rollback recovery, expiry and menu integration. The session worker implemented transport hand-over and continued pumping. The directory worker implemented seat leases and host migration. The ranked worker retained the signed-input requirements across recovery.

### Validation (2026-12-04, anthropic/claude-opus-5-5 re-architect) - FAIL

- **Citations.** `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 9983 citations in 2161 files, 632 Covers entries, 0 broken`. New code cites `classic-directory.md#seat-absence-and-host-migration` and `match-report.md#absence-and-recovery`; both sections exist and match the directory code.
- **Oracle.** Ran on the working tree (no run record; the tree was still moving: `packages/sim/src/ffi.rs` and `dist/botzin_sim.wasm` changed at 23:19–23:20Z during this pass). `packages/classic-directory` 56 pass, `apps/classic-directory` 46 pass, `apps/game` `src/scenes/match/net src/classic-network` 190 pass on rerun (the first run had 1 fail in `ranked-match.test.ts` "two peers settle one seed..." while the WASM was being rebuilt; that file alone and the rerun pass). `cargo test -p botzin-sim net::` 62 pass. Browser: `work/teams-round2.log` is `FAIL classic-teams agent-browser wait: ✗ Wait timed out after 120000ms` at `classic-teams.ts:259`. That is the new check that survivors advance 45 ticks while the guest is offline, so the main "no pause" criterion has no passing browser evidence. The ongoing browser run was not awaited.
- **Frames.** None compared; this task has no frame oracle.
- **Diff.**
  1. **Ranked: Exit Level voids a counted round (blocking).** `MenuContainer.tsx` `escapeFromGame()` now sends every room with more than one player to `session.away()`. The sealed farewell path (`requestPendingExit` + `match/leave-round` → `onExitReady`) now runs only for a lone player. In a counted 2-seat round the quitter's seat is filled with neutral input (`checkFiller` → `ranked.absent`). It is removed only at expiry, by the host's `drop` at its current tick about 150 s later. `missingSignature` then finds unexcused checkpoints and `finish` disables the report. A losing ranked player can therefore void any loss by pressing Exit Level, where before this change a deliberate departure produced a valid sealed report. The spec now documents this ("Missing evidence"), but it is a ranked-integrity regression the task did not decide. Next attempt: in a round that `counts`, keep the explicit sealed departure for Exit Level (or stamp a farewell at the quit before `away`), or get a recorded owner decision that quitting unranks the match.
  2. **Directory absence with a live link splits the seat (blocking).** `net-session.ts` `presence()` calls `left()` for any seat the directory reports `absent`. That is 6 s without a directory request, even when its P2P/relay link still carries its frames. After that, `received()` drops every frame from the seat (`lost.has(keyOf(slot))`). The seat itself is never told it was dropped, and its link never closes, so no rejoin or hand-over starts. A `present` state later is ignored. One slow or failed directory fetch therefore leaves that seat on a different history from the survivors for the rest of the match (desync or a stuck seat), and unranks a ranked round. No test covers `absent` while the link is alive. Next attempt: treat directory `absent` only as a host/expiry signal while the seat's link is live. Otherwise tell the seat it was dropped (send it the survivors' hand-over so it adopts it, as `restore_local_tail` intends), and add a unit test for absent-then-present while linked.
  3. **Browser oracle not green (blocking for close).** See Oracle. The harness was also rewritten in scope: the `--exit-reloading` pending-exit check was removed, which is fine because the behaviour changed. The new host-migration and Exit/Start reclaim steps need one passing run on the final tree.
  4. Nit: `presence.ts` `seatState` doc says `expired` covers "gave the grace up by leaving the room", but a `left` seat stays `absent` until its grace ends (the spec and code agree on the latter). Fix the comment.
  - Checked and fine: the directory `drop` is idempotent on its first tick, and a later host's different tick is refused while every peer adopts the agreed tick from `departures`. `apply_late_expiry` re-simulates and drops the recorder for a tick behind `confirmed`. `reopen` moves a migrated host to slot 0. A quit made offline is retried through `poll` with a stale-launch guard. `session.ts` does not relaunch while `away`.
- **Verdict.** FAIL: close items 1 and 2 (or get an owner decision on 1), then get one passing `classic-teams` 4-seat `--relay` run on the final tree with its record.

The owner chose to retain ranked scoring on disconnect. The second attempt adds authenticated absence intervals and signed input receipts. The four-seat browser run exposed a second loss after the same guest had already reloaded.

### Final checks (2026-12-04, main session) - PASS

The owner asked the main session to finish without subagents, so this pass is the main session's own check of the final tree, and no separate validator ran.

- **Builds.** The commit hook's native Clippy run found two findings the formatter had exposed (a safety comment in `ffi/recovery.rs`, a missing semicolon in `migration_tests.rs`). After fixing them the final WASM pair is sim `ed9644138` and validator `b5d12eb40`; `cargo test -p botzin-sim -p botzin-validator` (528 and 32 pass), the game networking tests (204 pass) and both records below ran on that pair.
- **First review, item 1 (Exit Level in a counted round).** Superseded by the owner's decision: the quitter's absence is authenticated by the directory, the validator re-simulates, and the loss still counts. `T-555-v5-award` passed 2 tests (award of 300 points; a changed receipt gives no award), record `work/runs/d84d03ee-40a865768c3a08b6/T-555-v5-award.result`.
- **First review, item 2 (directory absence with a live link).** `presence()` in `net-session.ts` now drops a seat on `absent` only when no game input arrived from it for the link-alive window, and `expired` alone overrides live traffic. Tests: "a delayed directory heartbeat leaves a seat with live authenticated game traffic in the mesh", "a directory-only suspension reopens on fresh peer traffic", "an assembling mesh keeps a connected seat during a stale directory poll".
- **First review, item 3 (browser oracle).** Four-seat `classic-teams --relay` on the RTX 3070 passed every step on the final tree, the full 150-second expiry included. Record `work/runs/d84d03ee-8cd5a5b2bb15557d/T-555-classic-teams.result`.
- **First review, item 4.** The `seatState` comment in `presence.ts` now matches the code.
- **Completion line.** `pnpm lint`, `pnpm format` and `pnpm typecheck` passed. `pnpm test` first stopped at a 30-second timeout in `@botzin/terrain` ("WebAssembly output equals the native digest"), a package this task does not touch, while the machine was loaded. The second run passed all 82 tasks (`work/completion-final.log`, `work/completion-final-test.log`).
