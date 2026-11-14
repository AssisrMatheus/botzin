# T-305: Sim tick wrappers meet the Rust performance rules

- **Goal:** G2
- **Agent:** re-architect (owner asked for an Opus worker, 2026-11-14)
- **Oracle:** PASS when all of these hold:
  1. New allocation-count tests beside the code (the pattern of `golden_match_tick_allocations`,
     `packages/sim/src/tests/sync.rs`) report 0 allocations per tick after warm-up for each wrapper of `tick_with`:
     the FFI run's tick (`Run` in `packages/sim/src/ffi.rs`), `Session::step` and `Session::resimulate`
     (`packages/sim/src/net/session.rs`), and `SnapshotRing::save` / `restore` (`packages/sim/src/rollback.rs`).
     A site that cannot reach 0 is listed in this file with its count per tick and the reason.
  2. `cargo test -p botzin-sim`, `cargo test -p botzin-validator` and `cargo test -p botzin-game-schema` pass, with
     no test weakened, skipped or edited to fit (golden hashes, `assert_eq!(state, reference.last)` and the existing
     allocation counts stay as they are).
  3. `sh work/opt-level/measure.sh t305` prints a WebAssembly and a native figure no slower than the baseline in
     `work/opt-level/result-3.txt` (7.2 µs and 1.8 µs per tick), and
     `botzin-validate check work/opt-level/3/synthetic/case-pristine.replay --docs work/opt-level/3/synthetic/docs --native`
     still prints `VALID ticks=4000 final_hash=0x7f1f7cb1a1b2f8c6`.
  4. Every `dyn` kept on the tick path has a before and after figure in the Attempt log showing the generic form
     was not faster, or is replaced by the generic form with its figure.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

Apply [`docs/best-practices/rust.md`](../../best-practices/rust.md) ("Performance wins", "Ownership follows the
data", "Traits") to the code that wraps the simulation tick, without changing any result.

## Done when

- [ ] Oracle item 1: allocation counts.
- [ ] Oracle item 2: crate tests.
- [ ] Oracle item 3: bench and replay hash.
- [ ] Oracle item 4: `dyn` figures.
- [ ] Other findings outside this scope are listed under "Notes / evidence" for later tasks, not fixed here.

## Notes / evidence

Write paths this task owns: `packages/sim/src/**`, `packages/game-schema/src/**` (only what `Clone` of the state
types needs), `packages/validator/src/**` (only if a signature it calls changes).

Found by the orchestrator, 2026-11-14 (read, not yet measured):

- `tick_with` itself is held to 0 allocations (T-125). Its wrappers are not.
- `packages/sim/src/ffi.rs:429`: `let mut next = self.state.clone();` on every tick, a full `MatchState` copy
  (`String`s and `Vec`s). `:265` keeps `prev`; `:300` clones each game event into `pending`.
- `packages/sim/src/net/session.rs:453`: `desired` returns a new `Vec<ClientInput>` per tick; `:575` and `:672`
  clone it into `TickInputs`; `:581` and `:678` clone the tick's events into a `Record`.
- `packages/sim/src/rollback.rs`: `SnapshotRing::save` and `restore` call `clone_from` and their comments say the
  slot's allocations are reused. No type in the repository implements `clone_from`
  (`grep -rn "fn clone_from" packages tooling apps` is empty), so with `#[derive(Clone)]` each call is expected to
  be a full `clone`. `HYPOTHESIS` until the allocation count confirms it on the pinned toolchain.
- `&dyn WorldQuery`, `&dyn ProjectileStep` and `&mut dyn FnMut(CollisionFace<'_>)` run through the whole tick
  (`tick.rs:43`, `player_physics.rs:43`, `player_sweep.rs:18`, `world.rs:111`, `interior_world.rs:1011`,
  `terrain_world/polys.rs:43`, about 36 sites).
- Measuring tool: `work/opt-level/measure.sh <label>` (builds the sim `.wasm`, writes fixtures, runs
  `botzin-validate bench` on WebAssembly and native). It replaces `packages/sim/dist/botzin_sim.wasm` under
  `work/.tree.lock`. The bench drives the validator's engine, so check that it reaches the wrapper being changed;
  add a narrower timing where it does not.

## Questions

None.

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).
