# T-134: Replay recorder

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** ADR 0020, Decision 7, row B, adapted to the owner's code-before-play rule (2026-11-07): an in-process
  headless two-peer rollback test (no browser; like T-127's spike in `work/t-127/`) plays the golden match, each peer's
  session exports its replay (MessagePack, INV-NET-001/004), and the input and hash sections are byte-equal between
  the two peers; the size per minute is reported; the export makes no per-tick allocation (the T-125 allocator test
  style); the completion line exits 0. The browser MVP run is a milestone check, not this task's oracle.
- **Attempts:** 1/3
- **Depends on:** T-133

## Objective

Record start record, input change runs and chunk hashes per session and export MessagePack (INV-NET-001/004). After the MVP.

## Done when

- [x] ADR 0020 Decision 7 row B passes (headless oracle, see Attempt 1)

## Notes / evidence

## Questions

## Attempt log

### Attempt 1: 2026-11-07, re-analyst (Sonnet)

- **Built:** `packages/sim/src/net/replay.rs` (`Recorder`, `ReplayHeader`, `ReplayLimits`, `digest_input`, export) and the
  hook in `NetSession::advance_confirmed` (`start_recording`, `export_replay`, `recorder`). Format: `docs/research/replay-format.md`.
  Placed in `botzin-sim` rather than a new crate (reason there). `NetSession` tests' helpers became `pub(super)` and
  `run` now goes through `run_with`, which starts recording on both peers.
- **Oracle:** `net::replay_tests::two_peers_export_byte_equal_replays`, `a_ten_minute_match_reports_its_replay_size`
  and `recording_a_tick_allocates_nothing`. Two peers over a 60 ms, 20 ms jitter, 2 % loss link (rollbacks asserted)
  export byte-equal files; the runs alone, re-simulated through the plain tick, reproduce every chunk hash and
  input digest; recording makes 0 allocations over 10 000 ticks (and when capped). Size: 54 866 B for the
  10-minute scripted match, 5 487 B per minute.
- **Dependency comparison:** `sha2` 0.10.9 (RustCrypto, pure Rust, builds for wasm32-unknown-unknown, already in
  `Cargo.lock` via trace-capture, incremental and stack-only) chosen over `ring` (C and assembly, needs a C toolchain
  for wasm32-unknown-unknown and is heavier than a hash needs) and over `blake3` (not SHA-256, which ADR 0020 D3 names).
- **Sim results unchanged:** `GOLDEN_HASH_10000` test passes; 177 lib tests pass.
- **Not changed:** the Oracle line; no apps/ files.

### 2026-11-07 orchestrator: closed

PASS. `cargo test -p botzin-sim replay`: `two_peers_export_byte_equal_replays` (60 ms, 2% loss link; exported runs
reproduce every chunk hash and input digest), `a_ten_minute_match_reports_its_replay_size` (54 866 B, about 5.5 KB
per minute) and `recording_a_tick_allocates_nothing` (0 over 10 000 ticks) pass; all 177 sim tests pass;
`GOLDEN_HASH_10000` unchanged. `sha2` chosen over `ring` and `blake3` in the Attempt log. The completion line failed
only on another agent's in-progress `nameplate.ts`; committed once the tree compiles.
