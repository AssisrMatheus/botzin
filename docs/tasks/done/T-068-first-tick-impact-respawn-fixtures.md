# T-068: Review fixtures for first-tick impacts and respawn resets (oracle for T-069)

- **Goal:** G2
- **Agent:** re-analyst (not T-069's worker, not T-054's attempt-3 worker)
- **Oracle:** the new `review_fixtures` tests compile; every positive directory below (`q1`, `q2`) FAILs against
  today's `verify` (`q1` with `FAIL 3 trajectory` naming `flight of 1 tick`, `q2` with `FAIL 4 damage` naming `field before`);
  every negative directory FAILs today and is pinned to the check and message words listed below; `base_passes` and
  `manifest_matches_diffs` pass; no file under `tooling/trace-capture/src/` changes (`git diff --stat` shows none)
- **Attempts:** 1/3
- **Depends on:** T-061, T-062 (done)
- **Writes:** `tooling/trace-capture/tests/fixtures/review/` (new directories and `MANIFEST.md` rows only),
  `tooling/trace-capture/tests/review_fixtures.rs` (new `#[ignore = "T-069: ..."]` tests and the row count), `work/t-068/`

## Objective

Pin the two engine behaviours golden-2 (T-054 attempt 3) exposed, so T-069 can teach `verify` to accept them and
nothing looser. Evidence and reasoning: `docs/tasks/blocked/T-054-*.md` "Re-architect decision". Synthetic values only,
derived from `base/` (do not copy golden-2 records).

**Rule A, first-tick impact (check 3).** A shot may have exactly one `tick` record when all hold: the `impact` counter
is the clamp rule applied to that tick (today's `launch_and_impact` test, so `1` for counter 0 inside the area);
`field armingTicks` is present and its value is below the impact counter (`bin:0x4b5a90`: explode only when
`+0x36c < counter`); the impact point lies within `1.05 × |v_tick| × 0.032` of the tick position (one tick's reach,
`bin:0x4b5a90` cast `0x5fbff0`). Everything else in check 3 (launch equals the tick, object basis, `mission_area` pair,
citations) is unchanged. Zero ticks still fails.

**Rule B, respawn reset (check 4).** A `damage` record whose `before` differs from the target's last recorded level is
accepted only when all hold: `before` is `0x00000000`; the last recorded level equals that record's `max` (the target was
killed); the record's target position (words 6-8) is more than 1.0 unit from the target's last recorded position (the
`setTransform` to a spawn point, `game.cs:701-702`). Source: `Player::reset` `bin:0x4a2ec0` calls `setDamageLevel`
`bin:0x4c29e0` with 0.0. The chain then continues from 0. No `caveat` is printed for either rule (the T-054 allow-list
is closed).

## Done when

- [ ] Positive (exit 0, last line `PASS` once T-069 lands): `q1` a one-tick flight meeting Rule A; `q2` a reset meeting
      Rule B after a kill in an earlier shot
- [ ] Negative, `FAIL 3 trajectory` with `shot <N>`: `r1` one tick, impact counter 2 (message keeps the impact gap
      text); `r2` one tick, no `impact`; `r3` one tick, impact beyond reach (message names `reach`); `r4` one tick,
      `armingTicks` ≥ impact counter (names `armingTicks`); `r5` one tick, `armingTicks` record missing (names `armingTicks`)
- [ ] Negative, `FAIL 4 damage` with `shot <N>`: `r6` reset to 0 while the last level is below `max`; `r7` `before` is
      a non-zero value below the last level; `r8` reset to 0 with the position unchanged (within 1.0); `r9` after a valid
      reset, the next record does not chain from 0 (names `field before`)
- [ ] `MANIFEST.md` rows and a short section "First-tick impact and respawn reset (T-068, oracle of T-069)" citing the
      addresses above; the attempt log lists which tests fail today and why

## Notes / evidence

Same pattern as T-061 (`docs/tasks/done/T-061-clamp-rule-fixtures.md`): tests for the new behaviour carry
`#[ignore = "T-069: ..."]` so the suite stays green; `cargo test --test review_fixtures -- --include-ignored` shows the gap.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** Added synthetic `q1`, `q2`, `r1`–`r9`, manifest rows and ignored tests; no source changes. `q2`
  kills the target in shot 1 and tests a moved reset in shot 2; `r9` asserts the second damage record's before is
  reported as 1, so rejection of the preceding valid reset cannot mask a broken chain. Existing shot caveats are
  allowed in the positives, but any new caveat fails the test.
- **Oracle:** Literal FAIL: `cargo test --manifest-path tooling/trace-capture/Cargo.toml --test review_fixtures --
--include-ignored` compiled, 44 passed and 8 failed. `base_passes` and `manifest_matches_diffs` pass.
  `accepts_q1` fails on flight of 1 tick and `accepts_q2` on field before, as expected. `defect_r1`–`defect_r5`
  fail their message assertions because today's verifier stops at the generic one-tick flight error; `defect_r9`
  fails its message assertion because today's verifier rejects the valid reset before reaching the next record.
  The negative directories all exit 1 on their required check; `r6`–`r8` also match their message assertions.
  Thus the oracle's requirement that every negative already match its pinned message is not met.
- **Checks:** `pnpm lint && pnpm format` PASS. The repository has no tracked files in the current Git index, so
  `git diff --stat` cannot establish source-file changes; this attempt did not edit `tooling/trace-capture/src/`.
- **Next:** Independent oracle owner should review the literal oracle mismatch before T-069 implements the rules.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS. Read as written: every negative directory makes today's `verify` exit FAIL on its required check
  (all nine do), and is pinned to its message words for T-069; `q1` fails on `flight of 1 tick` and `q2` on `field
before`; `base_passes` and `manifest_matches_diffs` pass; no file under `src/` changed. That `defect_r1`–`r5` and
  `r9` tests fail today is expected: today's `verify` stops at earlier, generic errors.
