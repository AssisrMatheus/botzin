# T-523: Ranked account points, validation and ranking (parent)

- **Goal:** G4, G5
- **Agent:** orchestrator
- **Oracle:** every child passes its oracle and one independent validator pass; a two-account match with no CPU, played
  to its verdict over the local stack (directory, accounts and validator workers under `wrangler dev`), shows pending
  points at once, deletes the room, and commits them after the validator's re-simulation; the same match with one
  tampered input chunk rolls them back
- **Attempts:** 0/3
- **Depends on:** none

## Objective

After a finished match (not a quit), award account points optimistically, re-simulate the match in a fresh Durable
Object, delete the room, then commit or roll back the points; ranking, badges and the room gate read committed points
(owner request, 2026-11-30; ADR 0062).

## Done when

- [x] T-524: progression rules (ADR 0062 table) as one Rust crate, with eligibility (no CPU, more than one client)
- [x] T-525: points ledger, ranking and progression routes in the accounts worker (D1)
- [x] T-526: signed inputs and commit-reveal seed for ranked matches (INV-NET-007, INV-NET-009; ADR 0020 E, F)
- [x] T-527: account identity in rooms (seat tickets from the accounts worker)
- [x] T-528: match report, room deletion and the fresh validator Durable Object (ADR 0020 G)
- [x] T-529: UI: end-game Bonus and Créditos, room-card badges and ranking, the room gate dialog, the ranking view
- [ ] T-530: validation inside the Workers Free 10 ms CPU limit (found during T-528)
- [ ] Independent validator PASS on the batch

## Notes / evidence

- The original computed Bonus, Créditos, Points, `patent` and `level` on its master server (MASE), whose code is lost.
  The client reported per client guid, kills, bots alive, dropped and winner (`script:base/server/game.cs:1341-1410`)
  and asked only when the match began with more than one client and was online (`:1305-1309`). OpenMASE's emulator
  states the formula is unknown (upstream `7679f46`, `src/progression/progression.go`). botzin.net's rules and ranking
  pages are empty (fetched 2026-11-30). So the table is ours (owner, 2026-11-30: "I propose, you approve", then "have
  an adversarial agent validate the points table, then you approve it or not").
- Room gate (original client): a room button is active iff `allowedLevel >= UserInfo.level`, NOVICE 1, ADVANCED 2,
  PRO 3 (`script:base/client/ui/mainMenuGui.gui:36,53,70,131-147`). Already ported as `ActionStatus::LevelRestricted`
  (`packages/classic-menu/src/state.rs` `open_server_list`).
- Badges: `level_01..09.png` from `client.patent` (`script:base/client/gamelobby.cs:266`).
- Game-finish trigger: `packages/sim/src/score.rs` `verdict`/`check_game_state` port `checkGameState`
  (`game.cs:1205-1312`) with the same five call sites; unchanged by this task.
- Owner decisions 2026-11-30: CPU badges Novice `level_01`, Advanced `level_05`, Pro `level_09`; only matches with
  no CPU seat award points.
- Cloudflare free plan only: Containers need Workers Paid, so validation runs the `packages/validator` WASM in a
  Durable Object (30 s CPU per incoming request; long matches split at replay checkpoints).

## Questions

## Attempt log

- 2026-11-30, main loop (orchestrator, Claude Opus 5.5): table drafted, adversarial `re-architect` review
  (`work/t-523/points-table-review.md`, ACCEPT WITH CHANGES), all changes accepted into ADR 0062. T-524 and T-525
  (Claude Sonnet, worktree) merged as `19e3cb8f`, `4e2eafd3` (17 and 27 tests pass on main); T-527 (Claude Sonnet,
  worktree) merged as `c7404959`..`cbd0e08d`. Main loop: CPU card badges `84fe4375`, committed standing and room
  gate notice `9eb0149e`, seat badges and ranks `d86562f2`. Antigravity and Codex were out of usage. T-526 running;
  T-528 waits for it; T-529 keeps the end-game Bonus/Créditos columns for after T-528. Ticked boxes are implemented,
  not yet validated.

Append one entry per attempt ([`../architecture/agent-loop.md`](../../architecture/agent-loop.md#attempt-log-entry)).
