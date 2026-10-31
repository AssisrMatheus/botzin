# T-052: Negative fixtures for `trace-capture verify` (oracle for T-053)

- **Goal:** G2
- **Agent:** re-analyst (must not be the worker of T-053)
- **Oracle:** `tooling/trace-capture/tests/fixtures/review/MANIFEST.md` has one row per item in the table below (id,
  directory, files changed, check that must fail); for each row, `diff -rq base/ <dir>/` lists exactly the row's files;
  and `cargo test --manifest-path tooling/trace-capture/Cargo.toml --test review_fixtures -- --include-ignored base_passes`
  PASSes (the current `verify` accepts `base/`). The per-defect assertions are `#[ignore]`d tests that are expected to
  FAIL until T-053 lands
- **Attempts:** 1/3
- **Depends on:** none. Runs in parallel with T-053 (disjoint write paths)
- **Writes:** `tooling/trace-capture/tests/fixtures/review/**`, `tooling/trace-capture/tests/review_fixtures.rs`. Nothing
  under `src/`

## Objective

Freeze a mechanical oracle for the review gaps (`work/t-042/verify-review.md`) before anyone hardens `verify`, so T-053's
worker does not write its own oracle (`architecture/validation.md`).

## Done when

- [x] `base/` is a synthetic, hand-made run directory in the current golden-1 format (`run.txt`, `shot-1..3.txt`) plus the
      records T-053 adds (`exe_origin`, numeric write `tick`, `effect`, `object` for every ticked projectile with its
      class, `launch` citing a creation-path address, `+0x40` citation on ticks). Values are invented, not copied from
      a game trace. Record syntax: one line per record, as in `tooling/trace-capture/src/trace.rs`; new record kinds are
      specified in `MANIFEST.md` so T-053 implements against them
- [x] One directory per row below, each with a single defect
- [x] `review_fixtures.rs`: `base_passes` (not ignored), and one `#[ignore]`d test per row asserting `verify` FAILs with
      the named check

| id  | Defect                                                                                        | Check that must fail |
| --- | --------------------------------------------------------------------------------------------- | -------------------- |
| 1a  | write record with tick `heartbeat`                                                            | provenance           |
| 1b  | `Con::evaluate` write with no `effect` records                                                | provenance           |
| 1c  | write missing address, bytes or reason                                                        | provenance           |
| 1d  | exe hash not retail and no `exe_origin` record                                                | provenance           |
| 2a  | a projectile ticked in the shot window not listed as `object`                                 | trajectory           |
| 2b  | listed companion with no class (neither flags with IsGhost set nor a cited stack-frame match) | trajectory           |
| 2c  | two objects classified server in one shot                                                     | trajectory           |
| 3a  | `launch` cited at `bin:0x4b5a90` (the tick) instead of a creation-path address                | trajectory           |
| 3b  | launch velocity off aim × muzzleVelocity × power (+ inherit) by more than 1e-3 relative       | trajectory           |
| 4a  | NaN or infinite float in a tick                                                               | trajectory           |
| 4b  | bot record missing a field                                                                    | provenance           |
| 4c  | damage `before` differs from that bot's last recorded level                                   | damage               |
| 4d  | `disabled` field with no width citation                                                       | provenance           |
| 4e  | tick record without a `+0x40` flags citation                                                  | trajectory           |
| 4f  | flight of 1 tick                                                                              | trajectory           |
| 4g  | damage at the max bound where `after` is not clamped                                          | damage               |
| s1  | `--scenario` requires a flight of 45+ ticks; none has it                                      | scenario             |
| s2  | `--scenario` requires damage to a bot other than the shooter; none                            | scenario             |
| s3  | `--scenario` requires 3 distinct aim pitches; only 2                                          | scenario             |
| s4  | `--scenario` requires a kill (level reaches max); none                                        | scenario             |

## Notes / evidence

Gap source: `work/t-042/verify-review.md`; decision: `docs/tasks/blocked/T-042-wine-trace-capture.md` "Re-architect
decision". Fixtures are synthetic; no values from `work/traces/` are committed.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** hand-specified the new record kinds in `tooling/trace-capture/tests/fixtures/review/MANIFEST.md` (`exe_origin`,
  numeric `write` tick, `effect`, `shooter`, `object`, `ticked`, `launch` creation-path citation, `+0x40` tick citation,
  `:u8` width suffix, muzzle/inherit fields, the `golden-2` scenario as a fifth check `scenario`), built `base/` (3 shots,
  2 bots, a kill, a 45-tick flight, pitches 0.30/0.45/0.60) and 20 one-defect directories from a throwaway generator
  (`work/t-052/gen.py`, not committed), and wrote `tests/review_fixtures.rs` (runs the `trace-capture` binary).
- **Oracle:** PASS. `cargo test --manifest-path tooling/trace-capture/Cargo.toml --test review_fixtures -- --include-ignored base_passes`
  gives `test tests::base_passes ... ok`, 1 passed. `manifest_matches_diffs` (not ignored) checks each row's files against
  the byte-level diff with `base/`: ok.
- **Learned:** today's `verify` accepts base and 18 of the 20 broken fixtures; only 4b and 4g are already rejected (kept
  to pin check names). `--scenario` is silently ignored by the current CLI, so `base_satisfies_scenario` asserts the
  `PASS 5 scenario` line to fail until T-053 adds it. The retail hash used for `exe_origin` is the installed
  `botzin.exe` (`9f62dda0…a329`, 489 984 bytes); T-053 may confirm that choice. The Cargo workspace was briefly
  unbuildable because of another worker's `packages/sim` manifest; retried after it was fixed.
- **Next:** T-053 implements against the MANIFEST and un-ignores the `defect_*` tests (it must not edit them or the
  fixtures; changes go through a new task).

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `review_fixtures -- --include-ignored base_passes` → 1 passed; `manifest_matches_diffs` →
  1 passed. 20 broken fixtures plus `base/`; 18 are accepted by today's `verify` (the gaps T-053 must close).
