# T-061: Review fixtures for the MissionArea counter clamp (oracle for T-062)

- **Goal:** G2
- **Agent:** re-analyst (not T-062's or T-054's worker)
- **Oracle:** the new `review_fixtures` tests compile and FAIL against today's `verify` (except `base/`, if it still passes), each failing directory prints `FAIL 3 trajectory` naming its shot, the positive directories exit 0 with `PASS` under the rule as specified, and `manifest_matches_diffs` passes
- **Attempts:** 1/3
- **Depends on:** T-053 (done)

## Objective

Spec from the T-054 re-architect review (`docs/tasks/open/T-054-*` Notes "Counter clamp rule"; mail archived at `work/t-054-review-mail.md`):

1. **T-061 (proposed id): clamp-rule review fixtures** (T-052 pattern). Agent `re-analyst`. Writes only
   `tooling/trace-capture/tests/fixtures/review/` (new directories, `MANIFEST.md` rows, `base/` gains the two
   `mission_area` records per shot) and `tests/review_fixtures.rs`. Synthetic values only. Required directories, each
   `FAIL 3 trajectory` with `shot <N>`: counter jumps to `L-32` while the previous position is inside; previous position
   outside, `n < L-32`, counter contiguous (missing clamp); outside but jump to a value other than `L-32`; jump with a null
   area; `mission_area` missing; one of two `mission_area` reads missing or the two disagree; citation lacking
   `bin:0x4b5baf` or `bin:0x497b60+0x68`; impact counter ≠ the rule applied to the last tick; a tick counter `>= L`.
   Positive directories (exit 0, `PASS`): a legitimate clamp; a position exactly on `x + w` (inside, no clamp); outside
   with `n >= L-32` (no clamp). Oracle: the new tests compile and FAIL against today's `verify` (except `base/` if it
   still passes), and `manifest_matches_diffs` passes.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** extended the T-052 fixtures (generator `work/t-061/gen.py`, scratch): `base/` and every existing fixture's
  shot files gained `mission_area` read 1 (before `launch`) and read 2 (before `impact`), synthetic area
  `-512 -512 1024 1024 bottom 10.0`; 13 negative directories `k1 k2 k3 k4 k5 k6a k6b k7 k8 k9 k10 k11 k12` and 5 positive
  `p1`-`p5` (p4 and p5 and k6a/k6b/k11 are additions beyond the listed set: the other four edges inclusive, the clamp on
  the last tick, each read missing alone, an impact jump with no predicted clamp); 18 `MANIFEST.md` rows plus a section
  defining the record and message words; 18 new `#[ignore = "T-062: ..."]` tests in `tests/review_fixtures.rs`; the
  row count assertion 20 to 38. No `src/` file changed.
- **Oracle:** `cargo test --test review_fixtures -- --include-ignored` (against today's `verify`) -> 28 passed, 13 FAILED
  (the 13 are the intended gap). Without `--include-ignored`: 2 passed (`base_passes`, `manifest_matches_diffs`), 39 ignored.
- **Output:** fail today: `accepts_p1 p3 p5`, `defect_k2 k3 k5 k6a k6b k7 k8 k9 k10 k12`. Pass today (already rejected or
  contiguous, so the oracle's "all FAIL" is not literally true): `defect_k1 k4 k11` (today's verify rejects any counter jump
  with `tick skipped or repeated` / the impact gap message; they pin that the clamp rule must not accept them) and
  `accepts_p2 p4` (no clamp predicted, contiguous counters; guards against `<` instead of `<=` bounds). The 23 earlier tests
  keep their meaning and still pass with `--include-ignored`; `manifest_matches_diffs` passes.
- **Learned:** the T-062 messages must name `mission_area` for missing, unequal or badly cited reads (`bin:0x4b5baf`,
  `0x68` for the two citation fixtures) and `lifetime` for a tick counter `>= L`; counter and impact messages keep today's
  text, with `expected 436` pinned for `k2`/`k3` (see `MANIFEST.md`, "The MissionArea counter clamp"). Mailed to T-062.
- **Next:** T-062 implements the rule in `flight.rs`/`trace.rs`; no fixture or test edit is needed.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `review_fixtures -- --include-ignored` → 28 passed, 13 failed (the 13 new clamp cases
  today's `verify` cannot judge); `base_passes` and `manifest_matches_diffs` pass. Accepted: k1, k4 and k11 already fail
  check 3 for other reasons today, and p2 and p4 have contiguous counters, so they pass either way; all five still pin
  the rule's behaviour for T-062. Message words pinned for T-062: `mission_area`, `lifetime`, `expected 436`.
