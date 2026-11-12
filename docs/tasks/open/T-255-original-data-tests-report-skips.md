# T-255: Tests that need original data report a skip, not a pass

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when every Rust and Bun test that returns early because an original file (`.ter`, `.mis`, `.dts`,
  `.ml`, scripts) is missing reports itself as skipped (`#[ignore]`-gated with a reason, or an explicit skip in Bun), and a
  run on a checkout without `work/` lists those tests as skipped with no `ok`/`pass` for them; a run with `work/` present
  runs and passes them as before.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

The T-243 validator (2026-11-12) found `packages/sim/tests/fluid_mask.rs`'s fixture check reports `ok` with nothing
checked when the `.ter` files are absent, so a clean CI checkout proves nothing. Find every such test and make the skip
visible.

## Done when

- [ ] Inventory of early-return tests on original data
- [ ] Each reports a skip with its reason
- [ ] Runs with and without `work/` show the difference

## Notes / evidence

- T-243 validation entry (`tasks/done/T-243-water-citations-shared-mask-fixture.md`).
- T-229 validator (2026-11-12): `real_caches_equal_the_live_bitmaps` (`tooling/asset-pack`) passes with
  `BOTZIN_REQUIRE_SOURCES` set and no cache present (the `checked == 0 ||` term comes first); require mode must fail then.

## Questions

## Attempt log
