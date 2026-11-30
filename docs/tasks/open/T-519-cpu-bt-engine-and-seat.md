# T-519: Behaviour-tree engine and the CPU seat

- **Goal:** G2
- **Agent:** re-architect
- **Oracle:** `cargo test -p botzin-sim cpu` (engine unit tests, loadout rules, and the determinism tests below) and the sim's existing tests unchanged
- **Attempts:** 0/3
- **Depends on:** none (child of T-518)

## Objective

The generic behaviour-tree engine, the CPU seat in the simulation and net session, the loadout roll, the hypothetical
trajectory trace and a baseline tree that plays a legal turn, all deterministic
([`../../specs/game/cpu-players.md`](../../specs/game/cpu-players.md), ADR 0061).

## Done when

- [ ] `packages/sim/src/cpu/bt/`: arena, statuses, Condition, Action, Sequence, Selector, utility selector, Inverter, Guard, Succeeder, Chance; draft checkpoint and restore; trace sink; no allocation in a tick; a test per node rule of the spec's table
- [ ] `ClientSetup.cpu` and `CpuDifficulty` (serde `novice|advanced|pro`), `CpuState` in the match state and in snapshots; outside inputs for a CPU seat ignored; `NetSession` never waits for, sends or predicts a CPU seat
- [ ] Plan, executor and lazy blackboard as specified; the blackboard exposes every slot the spec lists
- [ ] One trajectory function for a hypothetical shot (impact, damage and impulse per nearby bot), shared with the HUD aid, whose existing results do not change
- [ ] Loadout roll in `start_match` on its own RNG stream: generation rule per difficulty, attribute budget, at least one damaging weapon; readable by the shell (FFI) for warm-up
- [ ] A baseline tree, shared by the three difficulties until T-521, that aims at the nearest enemy and fires, so a CPU-only match reaches a verdict
- [ ] Determinism tests: the same seed twice gives equal state digests every tick; snapshot at a mid-turn tick, restore, continue gives the same digests; two `NetSession` peers with a CPU seat agree; a run with tracing on equals one with it off; a rejected selector branch leaves the RNG counter unchanged
- [ ] WASM builds; `packages/sim/dist` consumers typecheck

## Notes / evidence

Interface other tasks rely on (do not rename without telling the orchestrator): `ClientSetup.cpu`, `CpuDifficulty`,
the per-difficulty tree registry `cpu::brain::tree(difficulty)`, the blackboard slots, the plan variants.

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../../architecture/agent-loop.md#attempt-log-entry)).
