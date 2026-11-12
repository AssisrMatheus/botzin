# T-265: sim-derive's real-original tests report a skip

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when every test in `tooling/sim-derive/src/tests.rs` that reads the originals under `work/` (lines ~479,
  ~525 `real_originals`, ~558, ~641 `check_map_derives_and_validates` and its callers) and
  `apps/game/src/renderer/world4-sky-texel.test.ts` (early `return` without `chimneyfire.cs`) report a visible skip by the
  T-255 pattern (`#[ignore = "<reason>"]` and a hard failure when the data is missing; `test.skipIf` in Bun); proven with
  the originals present (they run and pass with `--ignored`) and hidden (they fail; Bun skips), as T-255 did.
- **Attempts:** 0/3
- **Depends on:** T-255

## Objective

Finish T-255's rule for the files it could not touch (T-255 validation, 2026-11-12).

## Done when

- [ ] sim-derive tests and the sky-texel test follow the T-255 pattern
- [ ] Proof with and without originals

## Notes / evidence

- `tasks/done/T-255-original-data-tests-report-skips.md`; `work/t-255/` (the hidden-originals method).

## Questions

## Attempt log
