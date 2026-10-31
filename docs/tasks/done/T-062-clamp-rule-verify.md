# T-062: Implement the MissionArea counter clamp rule in `verify`

- **Goal:** G2
- **Agent:** re-analyst (not T-061's or T-054's worker)
- **Oracle:** `cargo test --manifest-path tooling/trace-capture/Cargo.toml --test review_fixtures -- --include-ignored` all PASS; `rust-gate negative tooling/trace-capture` PASS; `verify work/traces/t-042-golden-1a` PASSes, or, if golden-1a lacks `mission_area` records, the worker reports it without weakening the rule; `verify work/traces/t-054-golden-2` FAILs check 3 for the missing record; no new `caveat` text
- **Attempts:** 1/3
- **Depends on:** T-061

## Objective

2. **T-062 (proposed id): implement the clamp rule in `verify`** (`flight.rs`, `trace.rs` parser). Agent `re-analyst`,
   depends on T-061. Oracle: `cargo test --test review_fixtures -- --include-ignored` all PASS, `rust-gate negative
tooling/trace-capture` PASS, `verify work/traces/t-042-golden-1a` still PASSes (if golden-1a lacks `mission_area`, the
   worker reports it instead of weakening the rule; the re-architect decides golden-1a's status), and `verify` on
   `work/traces/t-054-golden-2` FAILs 3 for the missing record. No new `caveat` text.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** implemented the rule from T-054 Notes in `flight.rs` (a `Clamp` with `next(counter, position)`; two-read
  `mission_area` check with exact citation items `bin:0x4b5baf` and `bin:0x497b60+0x4c/0x50/0x54/0x58/0x68`, order, equality;
  `c >= lifetimeTicks` fails with `lifetime`; impact counter from the last tick sample), `trace.rs` (`MissionArea`,
  `AreaBounds`, `outside` in `f64` on wrapping `i32` sums, `TraceError::BadRecord`), `addr.rs` (constants). Recorder: new
  breakpoint `0x4b5baf` (`capture.rs`), `Regs.eax` (`gdb.rs` prints `$eax` as the fourth `@@REGS` word; `gdblog.rs` accepts 3
  or 4), read 1 inserted before `launch`, read 2 before `impact`, null object as `-` fields; a recorder unit test covers it. No launch.
- **Oracle:** `cargo test --test review_fixtures -- --include-ignored` 41 passed, 0 failed; `rust-gate negative
tooling/trace-capture` all faults caught; `trace-capture` lint, typecheck, test PASS. `verify work/traces/t-054-golden-2`:
  `FAIL 3 trajectory: shot 1 field mission_area: expected two reads ... found 0` (no `--scenario` needed; with it, FAIL too).
  `verify work/traces/t-042-golden-1a`: `FAIL 3 trajectory` for the same reason (its shots have no `mission_area`
  record): reported, rule not weakened; the re-architect decides golden-1a's status. No new `caveat` text.
- **Unverified:** the recorder's read at `0x4b5baf` (`EAX` is the object, the stop follows a tracked tick) has not run in
  a launch; `HYPOTHESIS` until T-054 attempt 3.
- **Result:** PASS on the fixture oracle; golden-1a outcome reported as above.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `review_fixtures -- --include-ignored` 41 passed; `rust-gate negative` 9/9; golden-1a and
  golden-2 both `FAIL 3 trajectory: shot 1 field mission_area: expected two reads ... found 0` (reported, rule not
  weakened, as the Oracle allows). Golden-1a's status under the new rule goes to the re-architect reviewing T-054's
  final capture.
