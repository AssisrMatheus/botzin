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
