# T-069: Teach `verify` first-tick impacts and respawn resets; re-verify golden-2

- **Goal:** G2
- **Agent:** re-analyst (not T-068's worker)
- **Oracle:** (1) `cargo test --test review_fixtures -- --include-ignored` in `tooling/trace-capture` passes every test
  with the T-068 fixtures and tests unchanged (`git diff` of `tests/` is empty); (2) `rust-gate negative
tooling/trace-capture` passes; (3) with no launch, `trace-capture verify work/traces/t-054-golden-2 --scenario
work/traces/t-054-golden-2/scenario.txt` exits 0, prints `PASS 1 provenance` … `PASS 5 scenario` and a last line
  `PASS`, and its only `caveat` lines are on the T-054 Notes allow-list; (4) `sha256sum` of that directory's `run.txt`,
  `shot-1.txt`…`shot-5.txt` and `scenario.txt` equals the list in Notes
- **Attempts:** 1/3
- **Depends on:** T-068
- **Writes:** `tooling/trace-capture/src/flight.rs`, `tooling/trace-capture/src/verify.rs` (and a helper module if
  needed), `tooling/index.md` (the `verify` entry), `work/t-069/`, this task file

## Objective

Implement Rule A (check 3) and Rule B (check 4) exactly as written in `docs/tasks/open/T-068-*.md`, then run the
golden-2 verify. Evidence: `docs/tasks/blocked/T-054-*.md` "Re-architect decision" (`bin:0x4b5a90` first-tick
dispatch; `Player::reset` `bin:0x4a2ec0` → `setDamageLevel` `bin:0x4c29e0`(0.0)). Do not add `caveat` text. Do not
touch the trace, the scenario or the fixtures. If golden-2 fails for a reason other than these two rules, stop and
record it; do not widen a rule to make it pass.

## Done when

- [ ] Oracle items 1-4 pass; output pasted in the attempt log
- [ ] Doc comments on the two rules cite the addresses; `tooling/index.md` says what `verify` now accepts
- [ ] Mail `docs/mail/orchestrator.md` that T-054 can be closed on the item 3 output

## Notes / evidence

Golden-2 attempt-3 hashes (re-architect, 2026-10-30):

```text
b3bd3e25a8d1b5895f699b997710d416be5c76094a0268e230033d80ada5546a  run.txt
1c14478c2536864f129396099745744283179a7b51594111e82550626b4a06e6  shot-1.txt
f382ce6bebfc37edb1426d847b638b379443ffc4b2e91b68aeef798504693283  shot-2.txt
6b4b87662908a163d01ba39dc55fa36808df086fbaad40cd12f14027dae6e9d7  shot-3.txt
0f9343bf5926f27755b61cf2414aa2f0002d36d7823cf8dc1255fedf3063dfc2  shot-4.txt
742027ca0d08305e4ea93f7e1631e6c10aa99db6d3210b7c6a3d5c98f7237f36  shot-5.txt
bd17d016681bdba85b8b832b5c28aa468e2c1c6971a86e5e482ba68de49b5f3b  scenario.txt
```

Expected on golden-2: shots 1-4 are one-tick flights (Rule A); shot 4's shooter `0x04296cc0` damage goes
100 → 0 by reset (Rule B), position moves about 226 units.

Fixture `4f` decision (re-architect, 2026-10-30, oracle owner): **changed, not retired.** Its T-052 form (one tick,
impact counter 1, `armingTicks` 0, impact 0.3365 from the tick, reach 0.357) is a legal first-tick impact under Rule A
(`bin:0x4b5a90` explodes in the same tick when `+0x36c < counter`), the same shape as `q1`, so expecting FAIL
contradicted cited engine behaviour. Narrowing Rule A's reach to exclude it would be value-keyed and unjustified by the
binary. The row stood for "a flight of 1 tick", i.e. the old `MIN_FLIGHT_TICKS` proxy for a recording that lost ticks;
it now encodes that defect directly: base shot 1 with ticks 1-19 dropped and the base impact (counter 20, base position)
kept. Expected `FAIL 3 trajectory`, `shot 1`, words `tick, impact, counter` (verify prints `expected counter 1, got 20`).
Distinct from `r1` (counter 2, impact near the tick). Oracle item (1)'s "`git diff` of `tests/` is empty" is measured
against the tree after this change. Files: `tests/fixtures/review/4f/shot-1.txt` (impact line), `MANIFEST.md` (row 4f
and a note), `tests/review_fixtures.rs` (`defect_4f` only).

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Claude Sonnet)

- **Tried:** Rule A in `tooling/trace-capture/src/flight.rs` (`one_tick_impact`; the `MIN_FLIGHT_TICKS` early failure is gone,
  zero ticks still fail): one tick needs the impact counter from the clamp rule, `field armingTicks` present and below it,
  impact within `1.05 x |v_tick| x 0.032` of the tick position. Rule B in `src/verify.rs` (`reset_allowed`): `before` 0.0,
  last level equal to the record's `max`, position moved more than 1.0 from the bot's last recorded position (bot record
  or previous `damage`). No caveat text. No launch, no edit to tests, fixtures or `work/traces/`.
- **Oracle (1):** FAIL. `cargo test --test review_fixtures -- --include-ignored`: 51 passed, 1 failed, `defect_4f`.
  `q1`, `q2`, `r1`-`r9` and the T-061/T-062 rows all pass.
- **Oracle (2):** PASS. `rust-gate negative tooling/trace-capture`: 9/9 caught, baseline clean.
- **Oracle (3):** PASS. `verify work/traces/t-054-golden-2 --scenario .../scenario.txt`: `PASS 1 provenance`, `PASS 2 shots`,
  `PASS 3 trajectory`, `PASS 4 damage`, `PASS 5 scenario`, last line `PASS`; caveats: the exe_origin one, shot 1 after-fire,
  and `velInheritFactor is 0.3` for shots 1-5, all on the allow-list.
- **Oracle (4):** `sha256sum -c work/t-054/golden-2.sha256` OK for all 12 files before and after; the seven hashes in Notes match.
- **Learned:** Fixture `4f` (T-053, `tests/review_fixtures.rs:248-253`, expects `FAIL 3 trajectory` naming `tick` and
  `flight`) contradicts Rule A as T-068 wrote it. `4f` is `base/` with one tick, impact counter 1, `armingTicks` 0 and the
  impact point at base tick 1's position: gap 0.3365 units, tick-0 speed 10.63, reach `1.05 x 10.63 x 0.032` = 0.357. It meets all
  three Rule A conditions, exactly like `q1` (impact at the tick position). No rule that accepts `q1` and golden-2 at the
  stated 1.05 slack rejects `4f` without keying on its values, which `validation.md` forbids; the 4f test sits in the same
  oracle line as `q1` and cannot both hold. I did not edit the test or add a value-specific rule.
- **Next:** Re-architect decides: either `4f` becomes a defect that Rule A really rejects (e.g. its impact moved beyond
  reach, by the oracle owner, not me), or Rule A gets a tighter, justified reach that excludes an end-of-segment hit. Then
  re-run oracle item 1; items 2 to 4 already hold.

### Review: 2026-10-30, re-architect (oracle owner; not an attempt)

- **Decision:** `4f` changed to a truncated flight (see Notes). Rule A unchanged; no worker edited the oracle.
- **Oracle (1):** `cargo test --manifest-path tooling/trace-capture/Cargo.toml --test review_fixtures -- --include-ignored`:
  `test result: ok. 52 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out` (includes `manifest_matches_diffs`).
- **Next:** items 2-4 held in attempt 1 and `src/` is unchanged by this review; the orchestrator can confirm and close.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `review_fixtures -- --include-ignored` 52 passed (after the re-architect rewrote 4f to test
  lost ticks, not a legal first-tick impact); golden-2 `PASS 1 provenance` … `PASS 5 scenario`, `PASS` with allow-listed
  caveats only; `sha256sum -c work/t-054/golden-2.sha256` all OK; `rust-gate negative` 9/9 clean (a first run showed
  "baseline NOT clean" while another worker was compiling; the re-run was clean).
