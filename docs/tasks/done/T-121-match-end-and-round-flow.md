# T-121: Match end, round reset and score as the original plays them

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `docs/research/match-flow.md` documents, with citations (`base/server/game.cs` and other
  decompiled scripts by path and function, `bin:` addresses if the engine is involved), what the original does when a
  mission's game ends: the `gameOver` condition, the end delay, whether scores and kills reset or carry, what starts
  next (new mission, same map, lobby), and how bots respawn and health is restored; (2) `packages/sim` implements
  exactly that, with one `cargo test` per cited rule (`~/.cargo/bin/cargo test -p sim` exits 0); (3) any change to
  `GOLDEN_HASH_10000` is explained in the Attempt log; (4) `pnpm --filter @botzin/game test:e2e:mvp` still prints
  PASS for steps 1-4, 6 and 7; (5) the completion line exits 0. Where the evidence disagrees with step 5's expectation
  in `apps/game/e2e/mvp.ts` (for example, scores do not carry over), write it to `docs/mail/orchestrator.md`; never
  edit `mvp.ts`.
- **Attempts:** 2/3
- **Depends on:** T-117

## Objective

Close the sim part of MVP step 5 (T-117): today `end_mission` (`packages/sim/src/turn.rs`) zeroes scores, clears bots
and returns to `Lobby`; the evidence decides what the MVP should do instead (no lobby in the MVP: the next game starts
on the same map).

## Done when

- [x] Oracle items 1-5

## Notes / evidence

T-117 finding: `docs/tasks/done/T-117-mvp-end-to-end-oracle.md`, `docs/mail/orchestrator.md` (2026-11-07 entry).

Owner rule, 2026-11-07: validate from the code, not by playing. Oracle item (4), the MVP match run, is the last time a
played match serves as a routine regression check; later attempts rely on `cargo test` from the cited rules.

## Questions

- Resolved by `docs/mail/T-121.md`: prohibit new per-tick allocations; existing event and spawn buffers are T-125.

## Attempt log

### Attempt 1: 2026-11-07, re-analyst (Codex)

- **Tried:** compared the mission teardown against both stock script trees, traced Botzin's game, lobby and
  respawn scripts, and documented the recovered flow in `docs/research/match-flow.md`.
- **Oracle:** not run; port blocked on the allocation constraint and write scope. `GOLDEN_HASH_10000` unchanged.
- **Checks:** `pnpm lint`, `pnpm typecheck` and `pnpm test` exit 0; `pnpm format:check` exits 1 on
  `docs/mail/orchestrator.md` and `docs/research/index.md`. The completion line was not run: `pnpm format`
  writes repository-wide, including files outside the assigned scope and other workers' edits.
- **Learned:** a match normally returns to a lobby and clears score and kills; the next game requires readiness
  and an admin command. There is no round reset. `tick_with` returns an owned event `Vec`, `Ctx::emit` grows
  it during a tick, `earliest` builds another `Vec`, and `pick_spawn_point` allocates scratch. Existing
  consumers include `packages/rollback-gate`, outside this task's write scope.
- **Next:** resolve the allocation requirement and event-buffer interface with the orchestrator, then implement
  the fresh same-map mission and run the oracle. Browser skill CLI `agent-browser` was not on PATH in this shell;
  the MVP harness availability remains to be checked.

### Attempt 2: 2026-11-07, re-analyst (Codex)

- **Tried:** start the next same-map game after mission end, reusing bot and client storage, resetting score,
  kills, bot health, equipment and turn counters, and drawing a fresh order, team mix and wind. Each replacement
  bot gets a new entity id. Added restart and decoded parked-list tests and retained deep rollback verification.
- **Oracle:** `~/.cargo/bin/cargo test -p botzin-sim` PASS; `GOLDEN_HASH_10000` remains
  `0xf308_ce6d_f568_66f1`. The MVP browser oracle is waiting for the required `pgrep` guard to clear; PIDs
  120467 and 157185 are other workers' guard shells matching their own command text, reported to the orchestrator.
- **Checks:** `pnpm lint && pnpm format && pnpm typecheck && pnpm test` exits 0, including the new test.
- **MVP oracle:** `flock work/.e2e.lock pnpm --filter @botzin/game test:e2e:mvp` exits 0; steps 1–4, 6 and 7
  PASS. Step 1: both clients on relay, equal hash `8601671c0a6b7739` at tick 100; step 2: 43 alternating
  turns and clock expiry; step 3: shots, explosions, damage and push, with no health mismatches; step 4:
  one self-kill scored −2 on both pages; step 6: 22,492 equal per-tick hashes, no desync; step 7: geometries
  28, textures 34 and entities 2 before and after two local restarts. First output line:
  `PASS MVP step 1: both pages join by URL and agree on the match: clients [1,0] over ["relay","relay"], client count 2, hash at tick 100 8601671c0a6b7739 / 8601671c0a6b7739, same entity ids true`.
  Step 5 FAIL: round 22/28 after 22,492 ticks, no game-over and no HUD score; the score-carry expectation is
  contrary to the original and T-123 will align the oracle. Output: `work/t-121/mvp.out`, summary 6/7 PASS.
- **Next:** orchestrator review; lobby, readiness and admin start remain later work.

### 2026-11-07 orchestrator: closed

PASS. (1) `docs/research/match-flow.md` documents game over, the 10 s delay, `setClientDefaults` clearing score and
kills, and the lobby return, citing `base/server/game.cs`, `gamelobby.cs` and `missionLoad.cs`; (2) `cargo test -p
botzin-sim`: 160 passed, with the rules cited in `tests/rules.rs`; (3) `GOLDEN_HASH_10000` unchanged
(`0xf308_ce6d_f568_66f1`); (4) `work/t-121/mvp.out`: steps 1-4, 6 and 7 PASS (step 5 fails on the expectation T-123
aligns and the HUD score T-122 adds); (5) the completion line exits 0. The MVP restarts on the same map; the lobby
flow is later work in the research page.
