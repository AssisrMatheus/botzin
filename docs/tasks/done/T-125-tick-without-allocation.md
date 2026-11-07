# T-125: Tick path without heap allocation

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) a counting global allocator test in `packages/sim` runs 10 000 ticks of the golden match
  and reports zero allocations after warm-up; (2) `GOLDEN_HASH_10000` is unchanged; (3) `packages/rollback-gate` and
  every other consumer of `tick` build and pass their tests; (4) the completion line exits 0.
- **Attempts:** 3/3
- **Depends on:** T-121

## Objective

Remove the existing per-tick allocations T-121 found (`packages/sim/src/tick.rs` `earliest` candidates `Vec`,
`Ctx::emit`'s owned event `Vec`, spawn selection's `Vec`) with caller-owned, preallocated buffers, per the MEMORY rule.
Performance work after the MVP closes; it changes no behaviour.

Also from T-133 (2026-11-07): add the input-clamp event of ADR 0020 Decision 7 row A once events go to a
caller-owned buffer, and test that clamping an out-of-range input emits it without allocating.

Notes from T-133 for the clamp event: the shell's `createInputSource` sends zero axes and angles today, so future
non-neutral inputs must be sent on the Move lattice; and a decoded f32 angle can round below its encoding boundary,
so re-encoding it may change its code. Classify an angle as off-lattice by lattice membership, not by an
encode/decode inequality (`docs/research/move-clamp.md`).

## Done when

- [x] Oracle items 1-4

## Notes / evidence

## Questions

## Attempt log

### Attempt 1: 2026-11-07, re-analyst (Codex)

- **Investigated:** traced `tick` / `tick_with` consumers. The external Rust consumer is `packages/rollback-gate` (library and `src/bin/record.rs`); other calls are in `packages/sim` production code and tests. No other Rust workspace consumes this API in the `rg` results.
- **Findings:** beyond the three objective examples, tick paths allocate in `image.rs` (bot IDs, mounted weapon strings, ammo key, scripts and shots), `player_move.rs` (collision boxes), `projectile.rs` / `flight.rs` (removed projectiles and collision candidates), `turn.rs` (owned IDs, weapon strings and events), `damage.rs` (damage strings), and `respawn.rs` (owned inventory and strings). The golden scenario includes shots, damage and respawns; merely removing the three listed allocations would not pass the oracle.
- **Blocker:** a counting global allocator test needs an allocator implementation. `docs/best-practices/rust.md` permits `unsafe` only at FFI boundaries, so a test-local `GlobalAlloc` implementation is disallowed. A safe external counting-allocator test dependency would require updating the tracked root `Cargo.lock`, outside the explicitly permitted write paths. Request scope expansion to include `Cargo.lock` (or an owner-approved alternative). No code or oracle changed; allocator test and completion line not run.

### Attempt 2: 2026-11-07, re-analyst (Codex)

- **Allocator candidates:** crates.io metadata accessed 2026-11-07: [`allocation-counter` 0.8.1](https://crates.io/crates/allocation-counter), MIT/Apache-2.0, last release 2023-09-21, 6,775,270 downloads, provides a global allocator and thread-local measurement through a safe API; [`stats_alloc` 0.1.10](https://crates.io/crates/stats_alloc), MIT, last release 2022-03-30, 21,517,028 downloads, provides global allocator statistics but its regions count other test threads. Chose `allocation-counter` for isolated measurements during parallel tests. The sim cargo-deny advisories, bans and sources check passed in the completion run.
- **Tried:** removed allocation from scheduled candidate selection, image bot IDs and image script storage, and per-player collision-box collection; added a caller-buffer tick entry point and Move-lattice clamp signal. The old allocating tick API and its consumers have not yet been migrated. Exhaustive angle lattice test, clamp event test and golden hash sync test pass. The golden hash remains `0xf308_ce6d_f568_66f1`.
- **Allocator oracle:** `golden match: 793 allocations over 10000 ticks after warm-up` (FAIL; the new test intentionally remains failing). It measured 89,835 before the rewrite and 1,007 before borrowing the event buffer. No oracle input or golden was changed. Shots, damage, respawns, collision paths and buffer ownership still need work.
- **Blocker:** `packages/log-rs/src/filter.rs` `Filter::is_enabled` unconditionally calls `scope.to_lowercase()` for filtered messages, including `sim.turn` phase transitions, allocating on the tick thread even with debug logging disabled. Enabled records also allocate in the logger. Preserving dynamic logging and its filter semantics while guaranteeing no tick allocations requires changes in `packages/log-rs`, which is not a tick consumer and is outside the authorized write scope. Request permission to modify that package; avoiding the call or caching without invalidation would change behavior. This is a new blocker discovered by the allocator test, not a third failed implementation attempt.
- **Completion line:** stopped at `pnpm lint` on three errors in concurrently edited, out-of-scope `apps/game/e2e/classic.ts` (lines 226, 676 and 826); format, typecheck and test stages did not run. `cargo clippy -p botzin-sim --all-targets -- -D warnings` passed separately.

### Attempt 3: 2026-11-07, re-analyst (Codex)

- **Implemented:** caller-owned tick events and scratch buffers, lattice-membership clamp events, reusable scheduled-event, spawn, movement, projectile and explosion storage; migrated Rust tick callers in `packages/sim` and `packages/rollback-gate` (library and recorder). The log filter's ASCII tick scopes no longer allocate; its Unicode fallback keeps the original case behavior. Original trajectory order and values are covered by the existing tests and captured replay fixtures.
- **Oracle checks:** the allocator reports `golden match: 0 allocations over 10000 ticks after warm-up`; `GOLDEN_HASH_10000` remains `0xf308_ce6d_f568_66f1`. Clamp-event, exhaustive angle-lattice, ballistic allocation, terrain and static movement allocation, and post-restart text-pool checks pass. Logger tests pass; Rust consumers pass their tests; local captured movement, collision (`t-081-run2`) and flight replays pass. The default `t-081-run` is incomplete (`no start marker`), so the complete run2 was used.
- **Diagnostic logging finding:** with `BOTZIN_LOG=sim.turn:debug`, the allocator reports 14,854 allocations over the same 10,000 ticks. The filter no longer allocates, but enabled log field construction, rendering and the synchronous, user-provided sink can allocate from inside the tick. Arbitrary sinks cannot be made allocation-free by changing the filter. The owner has been asked whether to queue tick diagnostics and flush after the tick, preserving line content and order while delaying delivery, or retain synchronous logging. Do not claim the unconditional per-tick memory rule passes until this is resolved.
- **Completion line:** `pnpm lint && pnpm format && pnpm typecheck && pnpm test` PASS on the implementation above, including cargo-deny, native and wasm checks. The separate logging-enabled allocation result remains unresolved as described above.

### 2026-11-07 orchestrator: closed

PASS. (1) `golden_match_tick_allocations` (and `ballistic_match_tick_allocations`) report zero allocations after
warm-up over 10 000 ticks; (2) `GOLDEN_HASH_10000` unchanged (`0xf308_ce6d_f568_66f1`); (3) `packages/rollback-gate`
and every consumer build and pass (`cargo test -p botzin-sim`: 174 passed); (4) the completion line exits 0. The
clamp event from T-133 is in (`off_lattice_input_reports_a_clamp_event`, `clamp_event_does_not_allocate`). Test
dependency: `allocation-counter` (dev-only, compared in the Attempt log).

Decision on the worker's question: debug-level logging may allocate inside the tick (14 854 allocations measured).
It is an opt-in diagnostic, off by default and never on in a played match, so the MEMORY rule's per-tick paths are
met at default settings. Moving debug formatting after the tick is later work, not a blocker.
