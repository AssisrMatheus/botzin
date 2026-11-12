# T-265: sim-derive's real-original tests report a skip

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when every test in `tooling/sim-derive/src/tests.rs` that reads the originals under `work/` (lines ~479,
  ~525 `real_originals`, ~558, ~641 `check_map_derives_and_validates` and its callers) and
  `apps/game/src/renderer/world4-sky-texel.test.ts` (early `return` without `chimneyfire.cs`) report a visible skip by the
  T-255 pattern (`#[ignore = "<reason>"]` and a hard failure when the data is missing; `test.skipIf` in Bun); proven with
  the originals present (they run and pass with `--ignored`) and hidden (they fail; Bun skips), as T-255 did.
- **Attempts:** 1/3
- **Depends on:** T-255

## Objective

Finish T-255's rule for the files it could not touch (T-255 validation, 2026-11-12).

## Done when

- [x] sim-derive tests and the sky-texel test follow the T-255 pattern
- [x] Proof with and without originals

## Notes / evidence

- `tasks/done/T-255-original-data-tests-report-skips.md`; `work/t-255/` (the hidden-originals method).

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Change.** `tooling/sim-derive/src/tests.rs`: `native_and_wasm_agree_on_every_tick_of_the_real_world`, `iceland_`, `islands_`,
  `world_5_` and `world_4_derives_and_its_replays_validate` are `#[ignore = "<what it reads>"]`; `real_originals` returns
  `Result<Originals, String>` naming the missing file; `check_map_derives_and_validates` and the iceland test panic on `Err`;
  the world test panics on a missing content, `.ter` or shape file. No early `return` is left. Docs that said "Skipped where"
  now say `#[ignore]`d and fails. `apps/game/src/renderer/world4-sky-texel.test.ts`: the `chimneyfire.cs` test is
  `test.skipIf(!existsSync(CHIMNEYFIRE))`, the path a module constant.
- **Proof** (logs in `work/t-265/`).
  - Plain `cargo test -p botzin-sim-derive`: 11 ok, 10 ignored, the five converted ones listed `ignored, <reason>`.
  - With originals, `-- --ignored` (`proof.log`): all 10 ignored tests `ok` (the five converted plus the five `interior_tests`).
    Bun, originals present: 16 pass.
  - Originals hidden (empty tmpfs over `work/` in `unshare -Urm`; the real `work/` has 336 entries before and after):
    `--ignored --no-fail-fast`: 10 FAILED, 0 ok (`hidden-ignored.log`); plain run still lists them ignored. Bun: 15 pass, 1 skip,
    0 fail (`hidden-bun.log`).
  - clippy `-D warnings --all-targets` and `cargo fmt --check` clean on `botzin-sim-derive`; `eslint`, `prettier` and
    `tsc --noEmit` on the TS file clean (see the run notes in the reply).

### Validation (re-architect Opus, 2026-11-12)

- **Verdict: PASS.** Logs: `work/t-252-val/cargo.log`, `hidden-ignored.log`, `bun-sky.log`.
- With originals: `cargo test -p botzin-sim-derive tests:: -- --ignored`: 10/10 ok (the five converted plus the five `interior_tests`). A plain run
  lists the 10 as `ignored, <reason>` (11 passed).
- Hidden (empty tmpfs over `work/` in `unshare -Urm`; the real `work/` read 337 entries before and after): `cargo test --no-fail-fast
-p botzin-sim-derive -- --ignored`: 10 FAILED, 0 passed. Each panic names the missing `.ter` or DIF. A plain run is still
  11 passed, 10 ignored. Bun `world4-sky-texel.test.ts`: 16 pass with originals; 15 pass, 1 skip, 0 fail when hidden.
- No early `return` on missing data is left in `tests.rs`. The Rust change landed in `59e6de4` (T-261's commit), not `0fd388f`.
- Provenance note: `work/t-265/proof.sh` passes `--no-fail-fast` after `--`, which libtest rejects ("Unrecognized option"),
  so that script as written does not produce `hidden-ignored.log`. The result reproduces with the flag on the cargo side.
