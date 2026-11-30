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
