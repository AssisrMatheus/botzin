# T-519: Behaviour-tree engine and the CPU seat

- **Goal:** G2
- **Agent:** re-architect
- **Oracle:** `cargo test -p botzin-sim cpu` (engine unit tests, loadout rules, and the determinism tests below) and the sim's existing tests unchanged
- **Attempts:** 1/3
- **Depends on:** none (child of T-518)

## Objective

The generic behaviour-tree engine, the CPU seat in the simulation and net session, the loadout roll, the hypothetical
trajectory trace and a baseline tree that plays a legal turn, all deterministic
([`../../specs/game/cpu-players.md`](../../specs/game/cpu-players.md), ADR 0061).

## Done when

- [x] `packages/sim/src/cpu/bt/`: arena, statuses, Condition, Action, Sequence, Selector, utility selector, Inverter, Guard, Succeeder, Chance; draft checkpoint and restore; trace sink; no allocation in a tick; a test per node rule of the spec's table
- [x] `ClientSetup.cpu` and `CpuDifficulty` (serde `novice|advanced|pro`), `CpuState` in the match state and in snapshots; outside inputs for a CPU seat ignored; `NetSession` never waits for, sends or predicts a CPU seat
- [x] Plan, executor and lazy blackboard as specified; the blackboard exposes every slot the spec lists
- [x] One trajectory function for a hypothetical shot (impact, damage and impulse per nearby bot), shared with the HUD aid, whose existing results do not change
- [x] Loadout roll in `start_match` on its own RNG stream: generation rule per difficulty, attribute budget, at least one damaging weapon; readable by the shell (FFI) for warm-up
- [x] A baseline tree, shared by the three difficulties until T-521, that aims at the nearest enemy and fires, so a CPU-only match reaches a verdict
- [x] Determinism tests: the same seed twice gives equal state digests every tick; snapshot at a mid-turn tick, restore, continue gives the same digests; two `NetSession` peers with a CPU seat agree; a run with tracing on equals one with it off; a rejected selector branch leaves the RNG counter unchanged
- [x] WASM builds; `packages/sim/dist` consumers typecheck

## Notes / evidence

Interface other tasks rely on (do not rename without telling the orchestrator): `ClientSetup.cpu`, `CpuDifficulty`,
the per-difficulty tree registry `cpu::brain::tree(difficulty)`, the blackboard slots, the plan variants.

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-30, re-architect (Opus 5.5, T3 implementation sub-agent)

- **Tried:** the engine, the seat and a baseline tree as specified, plus the owner's mid-task additions (several CPUs
  per team; no fog of war; intentions across turns and care packages; turn time).
  - Engine `packages/sim/src/cpu/bt/`: flat arena from a nested `Spec`, `Family` trait whose leaf types are plain fn
    pointers (a GAT-projected fn pointer does not coerce, so each family names its leaf types), Condition / Action /
    Sequence / Selector / Utility (≤16 children, one draw, score-order fallback) / Inverter / Guard / Succeeder /
    Chance, draft checkpoint and restore, `TraceSink` (`NoTrace`, fixed `TraceBuffer`), `Tree::single`.
  - Seat: `ClientSetup.cpu`, schema `CpuDifficulty`, `CpuState` (+ `CpuPlan`, `CpuShot`, `CpuSearch`, `CpuWatch`,
    `CpuIntention`, `CpuSubject`, `CpuIntentionRecord`) in `MatchState.cpus` (skipped when empty: old hashes
    unchanged). `tick_with` merges inputs first (`cpu::merge_inputs`: outside CPU inputs dropped, CPU inputs computed
    from the pre-tick state, client order). `NetSession` and `SoloHistory` keep only people in their client order.
  - Perception (lazy blackboard, at-most-once slots), executor (lattice-quantised eased turns, overshoot, charge and
    release), search (budgeted grid over `trajectory::predict_shot`), plan durations (`cpu/plan.rs`), intentions
    (`cpu/intention.rs`: `compare` → Continue / Adapt / Drop), loadout (`cpu/loadout.rs`, per-seat `cpu_loadout` key),
    registry `cpu::brain::tree(difficulty)` (baseline for all three).
  - `trajectory.rs`: the aid's loop moved into a shared `fly`; `predict_shot` adds the hypothetical launch
    (`muzzle_aim::sample_aimed`, `flight::mounted_segment_at`) and per-bot damage and impulse.
  - FFI: setup `cpu` field (`botDef`/`items` optional for a CPU, unnamed CPU named `CPU <Difficulty>` in a named
    room), `botzin_sim_cpu_loadouts_ptr` / `_len` (JSON); TS `cpuLoadouts()` in `sim-wasm.ts`.
- **Oracle:** `cargo test -p botzin-sim` (with `-p botzin-game-schema -p botzin-rollback-gate`) → PASS;
  `cargo test -p botzin-sim --lib cpu` → 33 passed; `peers_with_cpu_seats_agree_and_never_exchange_their_inputs` →
  PASS; `--test world_2 -- --ignored` (trajectory aid with the original data, `work/` symlinked from the main
  checkout) → 5 passed; `cargo clippy --all-targets` for the three crates → clean; `pnpm --filter @botzin/sim build`
  → `botzin_sim.wasm` 2065965 bytes, both new exports present; `tsc --noEmit` for `@botzin/game` → clean;
  `doc-links check` → 0 broken. Logs: `work/t-519/`.
- **Output:** a Novice-vs-Pro CPU-only match on a flat solid ground reaches a verdict at tick 7981 (21 hits,
  scores 4 / −2); restored mid-turn snapshots (clone and JSON) continue with equal digests.
- **Learned:** `FlatWorld` has no movement model, so bots never turn on it: CPU tests use a solid `Ground` at z 50
  (above `world_1`'s kill volume and water, below its spawns). The schema generator writes unformatted JSON; run
  Prettier on `packages/game-schema/schema/` after `BOTZIN_UPDATE_SCHEMAS=1`.
- **Next:** independent validation. Interface for T-521: `cpu::brain::{tree, Brain, Draft, CpuFamily, condition,
action, guard, scored}`, leaves in `cpu::brain::leaves`, blackboard slots in `cpu::perception::Blackboard`,
  `cpu::plan::*` estimates, `cpu::intention::{compare, form, refresh, tolerance, Verdict}`, `cpu::executor::tuning`.

### Validation (2026-11-30, anthropic/claude-opus-5-5 re-architect) - PASS

- **Oracle.** `work/runs/29039677-3549b91f34110e5e/cargo-test-sim.result` (`cargo test -p botzin-sim -p botzin-game-schema`, exit 0, lib 496 passed, 33 ok result lines, tournament, golden digest and budget tests included); `work/runs/29039677-3549b91f34110e5e/e2e-cpu-match.result` (`PASS game e2e`, 7/7 checks, ADAPTER nvidia/ampere, HDR off; earlier `ab6aa732-*` records ignored: other tree). Both valid for HEAD 29039677 with `botzin_sim.wasm` sha256 c6f2eee4…; classic-directory 22 pass, ui `src/menu/room` 10 pass, storybook 454 pass, game unit tests of the touched files 212 pass, DOM (RoomVisuals, match-hud, TouchLayerContainer) 69 pass; `doc-links check` → `PASS doc-links check: 8663 citations in 1972 files, 575 Covers entries, 0 broken`.
- **Mutations (each reverted, tree clean).** Selector without `ctx.restore(entry)` (`cpu/bt/mod.rs:591`) → `selector_restores_the_entry_draft_for_each_child` and `a_rejected_branch_leaves_the_rng_counter_unchanged` FAIL; `cpus` left out of `StateCopier` (`state_copy.rs:139`) → `the_copy_restores_every_field_of_match_state` and `peers_with_cpu_seats_agree_and_never_exchange_their_inputs` FAIL; outside CPU inputs kept (`cpu/mod.rs:122`) → `outside_inputs_for_a_cpu_seat_are_ignored` FAIL.
- **Frames.** None compared (no frame oracle in these tasks).
- **Citations.** No claim about the original. ADR 0061 and `cpu-players.md` cited from the code; Covers lists `packages/sim/src/cpu/`.
- **Diff.** Determinism: CPU math uses `crate::dmath` only (no std transcendentals, no clock outside the test bench, no HashMap; content maps are BTreeMap; sorts by client id); randomness only from `rng::draw_keyed(seed, seat_key(...), draft.draws)`; all memory in `CpuState` inside `MatchState.cpus`, copied by `StateCopier` and hashed by the serde `state_hash` (skip predicates compare to the default). INV-NET-008: CPU inputs are `ClientInput`s merged into the tick input list before the normal reduction. INV-NET-007: `NetSession::seated` and `SoloHistory` keep only `cpu::human_ids`, an all-CPU session seats an observer. Engine, seat, loadout, shared `predict_shot` match the Done-when. No weakened test found (T-519 tests restated by T-521 under the owner rule change, stated in its log).
- **Verdict.** PASS.
