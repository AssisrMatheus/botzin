# T-521: Novice, Advanced and Pro CPU behaviours

- **Goal:** G2
- **Agent:** re-architect
- **Oracle:** `cargo test -p botzin-sim cpu` including the headless tournament test: over a fixed seed set, Pro beats Advanced and Advanced beats Novice in more than 60% of matches, every match reaches a verdict, and the golden CPU-match digest is stable across two runs
- **Attempts:** 1/3
- **Depends on:** T-519

## Objective

Three trees on the T-519 engine that play like people of three skill levels
([`../../specs/game/cpu-players.md`](../../specs/game/cpu-players.md) "Difficulties"; ADR 0061).

## Done when

- [x] `packages/sim/src/cpu/brain/`: one tree per difficulty built from shared leaves; values in one tuning table per difficulty, exposed as the `cpu` lever group in development
- [x] Perception by difficulty: Novice ignores wind and guesses ranges; Advanced estimates with error; Pro reads exact state and simulates every weapon and bot
- [x] Behaviours, each a tested leaf or subtree: choose target (nearest, weakest, closest to a fall); choose weapon from the tray by range, splash and ammo; shot search and bracketing from the previous miss; knock-off shots that push an enemy into a fall or kill volume; finish a weak enemy; avoid self and team damage; switch bot for a better shot or to save one in danger; walk for line of fire or away from an edge; teleport closer when no shot reaches, or out of danger; wall gun before shooting when exposed or when nearly dead; decoy; act under a low turn clock; gestures after a kill
- [x] Intentions across turns and care packages as the spec's two sections say: walk to a field item; multi-turn goals stored in `CpuState`, re-checked with tolerances at each turn, continued, adapted or dropped; tests for each outcome (subject gone, moved a little, moved far, better opportunity, turn limit)
- [x] Turn time as the spec's section says: step duration estimates, plans that fit the time left, time cost in every option's score (walk on long turns, teleport or shoot in place on short ones), low-clock fallback, thinking time scaled to the turn; tests with the same state at a short and a long `turn_time_ms` choosing differently
- [x] Weapon roles from datablock fields, the per-turn reach table at power steps of 5, goals-first candidate generation and one scored choice, as the spec's "Choosing a weapon and where to shoot" says; tests: a role per tray weapon of the content pack, table against `predict_shot`, a state where the engineering weapon wins and one where the damage weapon wins
- [x] Human-like execution: thinking time, aim easing with overshoot and correction, power error, hesitation, all from the CPU RNG streams and scaled by difficulty; Pro is near perfect
- [x] Unit tests per leaf on built states; the tournament test and the golden digest of the oracle
- [x] Cost: the per-tick trace budget holds; a decision tick's time is reported by a bench test

## Notes / evidence

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-30, re-architect (Opus 5.5, T3 implementation sub-agent)

- **Tried:** the three trees, the owner's "Choosing a weapon and where to shoot" folded into the one search, and the
  owner's G2 loadout rule.
  - `cpu/tuning.rs`: one `Tuning` per difficulty (execution, perception, search resolution, goal families, score
    weights), a per-thread lever override set only through the new debug exports `botzin_sim_cpu_tuning_len` /
    `_ptr` / `_set` (refused for a rollback session). `cpu/roles.rs`: weapon roles from datablock fields.
  - `cpu/search.rs` replaces the T-519 grid: per-turn reach tables (`CpuReachTable` in the new `CpuState.tactics`)
    at power steps of 5 (Novice 10) for 3 pitches (Novice 2), uncharged weapons stepping the pitch; goal candidates
    read from the table, refined (Advanced 1 trace, Pro up to 5: charge on the image's power lattice, then elevation),
    scored (damage, kills, knock-offs from the predicted impulse, own harm, miss, time share, scarce teleport ammo, the
    shot a walk still leaves time for); best per goal kind in `CpuSearch.options`.
  - `cpu/brain/{trees,leaves}.rs`: three trees from shared subtrees (spec "As built (T-521)" table of families);
    intention re-check at the turn start, commit drops an intention a better family leaves behind; low-clock
    fallback; hesitation; gestures after a kill (client `kills`). `cpu/mod.rs` observe: bracketing correction
    (`CpuAdjust`). Executor: releases on the charge-lattice step nearest the target; uncharged releases; a wall keeps
    the turn (`walled`). Perception: probe-based distance to a fall (the horizontal kill-volume distance read 0 for
    every bot on `world_1`), tray roles, `path_safe`.
  - Loadout: the difficulty's generations hold in every room; `setup.rs` (`generation_filtered`) admits a CPU seat's
    rolled loadout (the minimal change outside `cpu/`). T-519 tests restated where they pinned replaced behaviour: the
    G2-room loadout test (owner rule change) and the "baseline tree keeps the intention" line of
    `an_intention_lives_in_the_draft_and_survives_snapshots` (now: kept, refreshed or dropped, never changed; its
    snapshot and digest checks unchanged). `CpuState` literals in `sim/src/tests/state_copy.rs` and
    `game-schema/src/tests/state_clone.rs` gained the new field. Shell: `apps/game/src/debug/cpu-levers.ts` (+ test);
    exposing the exports in `scenes/match/sim/sim-wasm.ts` and binding the group are left to the orchestrator
    (outside this task's paths).
- **Oracle:** `cargo test -p botzin-sim` → PASS (lib 496 passed, every integration suite ok, 31 result lines);
  tournament (10 seeds, each side on each team, wins on score only): Pro beat Advanced 15 of 20, Advanced beat Novice
  17 of 20, every match reached a verdict; golden CPU-match digest `0x116888a84d711b0d`, equal in two runs and in the
  dev and release profiles; bench (dev profile, CPU work alone): decision tick mean 81 µs, p99 1457 µs; think tick
  mean 697 µs, p99 1701 µs (release: 5 µs / 131 µs and 66 µs / 200 µs); at most 14 traces in one Pro tick (budget 10
  plus a 5-trace refinement). `pnpm run lint` in `packages/sim` and `packages/game-schema` (rustfmt, clippy host and
  wasm32) → clean; `RUSTDOCFLAGS="-D warnings" cargo doc --no-deps --document-private-items --locked` → clean;
  `cargo test -p botzin-game-schema` → PASS; `pnpm run build` → `botzin_sim.wasm` 2180805 bytes; `bun test
src/debug/cpu-levers.test.ts` → 3 pass. Logs: `work/t-521/`.
- **Learned:** `predict_shot` matches the real flight exactly at the fired aim; Pro's early misses were sensitivity:
  flat rows land at a shallow angle, so 0.003 rad or one power tick moved the landing 15+ units, and the release tick
  adds one charge step before the copy. A tie at the time limit is a coin flip (`score.rs`, `Stream::Verdict`), so
  the tournament counts wins on score only. The lobby accepts only 15/18/21 s turns.
- **Next:** independent validation; the orchestrator exposes `botzin_sim_cpu_tuning_*` in
  `scenes/match/sim/sim-wasm.ts` and binds `cpuLevers` with `cpuLeverBindings` in a local debug match.

- **Lever wiring:** `cpu-levers.ts` lint fixed (JSDoc, module order, no unused `NUMBERS`), `bindCpuLevers` and refusal
  texts added; `sim-wasm.ts` exposes `cpuTuning` (`read`/`write` over `botzin_sim_cpu_tuning_*`); `scene.ts` binds the
  group over the local session in debug builds (`body.cpuTuning`, `bindScopedLevers`); a networked match throws "needs a
  local match". Test added for the registry path; docs updated.

### Validation (2026-11-30, anthropic/claude-opus-5-5 re-architect) - PASS

- **Oracle.** `work/runs/29039677-3549b91f34110e5e/cargo-test-sim.result` (`cargo test -p botzin-sim -p botzin-game-schema`, exit 0, lib 496 passed, 33 ok result lines, tournament, golden digest and budget tests included); `work/runs/29039677-3549b91f34110e5e/e2e-cpu-match.result` (`PASS game e2e`, 7/7 checks, ADAPTER nvidia/ampere, HDR off; earlier `ab6aa732-*` records ignored: other tree). Both valid for HEAD 29039677 with `botzin_sim.wasm` sha256 c6f2eee4…; classic-directory 22 pass, ui `src/menu/room` 10 pass, storybook 454 pass, game unit tests of the touched files 212 pass, DOM (RoomVisuals, match-hud, TouchLayerContainer) 69 pass; `doc-links check` → `PASS doc-links check: 8663 citations in 1972 files, 575 Covers entries, 0 broken`.
- **Mutations (each reverted, tree clean).** Selector without `ctx.restore(entry)` (`cpu/bt/mod.rs:591`) → `selector_restores_the_entry_draft_for_each_child` and `a_rejected_branch_leaves_the_rng_counter_unchanged` FAIL; `cpus` left out of `StateCopier` (`state_copy.rs:139`) → `the_copy_restores_every_field_of_match_state` and `peers_with_cpu_seats_agree_and_never_exchange_their_inputs` FAIL; outside CPU inputs kept (`cpu/mod.rs:122`) → `outside_inputs_for_a_cpu_seat_are_ignored` FAIL.
- **Frames.** None compared (no frame oracle in these tasks).
- **Citations.** Weapon roles from `WeaponDef` fields only (`cpu/roles.rs` `classify`: engineering, damage, radius, impulse, `is_ballistic`, `power_rate`, `disable_end_turn`; no names). Loadout `difficulty_allows`: Novice/Advanced generation 1 only, Pro 1 or 2, in every room (`cpu/loadout.rs:78-82`, `setup.rs` admits a CPU seat's roll).
- **Diff.** Perception states no fog of war and reads exact state; intentions re-checked with per-kind tolerances (`intentions_continue_adapt_or_drop_at_the_turn_start`: continue, adapt, drop for gone, far, turn limit, better family); turn length changes choices (`a_long_and_a_short_turn_choose_differently`, `out_of_reach_a_long_turn_walks_and_a_short_one_teleports`). Tournament (`cpu/tournament.rs`): 10 fixed seeds, each side on each team, every match must reach `RunStage::Over`, a win needs the verdict and a higher score, threshold >60 %; golden digest asserted equal across two runs and to the constant. Budget: the executor calls `search::step` once per tick with `traces_per_tick`, `predict_shot` is only called inside it, and the bench asserts `traced <= budget + refine`. The tuning override is per thread, not per session; safe because each match instantiates its own WASM and `botzin_sim_cpu_tuning_set` refuses a rollback session.
- **Verdict.** PASS.
