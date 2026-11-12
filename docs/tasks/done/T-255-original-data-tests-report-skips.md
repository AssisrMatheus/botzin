# T-255: Tests that need original data report a skip, not a pass

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when every Rust and Bun test that returns early because an original file (`.ter`, `.mis`, `.dts`,
  `.ml`, scripts) is missing reports itself as skipped (`#[ignore]`-gated with a reason, or an explicit skip in Bun), and a
  run on a checkout without `work/` lists those tests as skipped with no `ok`/`pass` for them; a run with `work/` present
  runs and passes them as before.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

The T-243 validator (2026-11-12) found `packages/sim/tests/fluid_mask.rs`'s fixture check reports `ok` with nothing
checked when the `.ter` files are absent, so a clean CI checkout proves nothing. Find every such test and make the skip
visible.

## Done when

- [x] Inventory of early-return tests on original data
- [x] Each reports a skip with its reason
- [x] Runs with and without `work/` show the difference

## Notes / evidence

- T-243 validation entry (`tasks/done/T-243-water-citations-shared-mask-fixture.md`).
- T-229 validator (2026-11-12): `real_caches_equal_the_live_bitmaps` (`tooling/asset-pack`) passes with
  `BOTZIN_REQUIRE_SOURCES` set and no cache present (the `checked == 0 ||` term comes first); require mode must fail then.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

**Pattern chosen.** `#[ignore = "<what it reads>"]` plus a hard failure (no early `return`) when the file is missing: it is the
repo's dominant pattern (about 130 existing `#[ignore]` tests in `packages/sim/tests`, `damage-ref`, `ballistics-ref`,
`dts-collision`, `terrain`, `sim-derive/src/interior_tests.rs`). `rust-gate test` runs plain `cargo test`
(`tooling/rust-gate/src/gates.ts:74`), so these tests are listed `ignored` in `pnpm test` and run with `-- --ignored` on a host
with `work/`. `BOTZIN_REQUIRE_SOURCES` is gone (its three users were converted).

**Inventory** (grep of `exists()`, `is_dir()`, `return`, `let Ok/Some ... else`, `work/` over every Rust test and every `*.test.ts`):

| Where                                                                        | Test                                                                                                                       | Was                                                                                                               |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `packages/sim/tests/fluid_mask.rs`                                           | `the_shared_fixture_holds_every_water_block_the_sim_builds`                                                                | `Ok(())` when a `.ter` was absent (the T-243 finding)                                                             |
| `packages/dif/tests/assets.rs`                                               | `all_seven_files_parse_to_the_last_byte`, `damaged_real_files_fail`                                                        | printed `SKIP`, passed                                                                                            |
| `tooling/gft-convert/src/lib.rs`                                             | `arial_14_matches_t109`                                                                                                    | `return`                                                                                                          |
| `tooling/content-import/src/tests.rs`                                        | 7 tests through `sources()`                                                                                                | `return` (warning, or panic under `BOTZIN_REQUIRE_SOURCES`)                                                       |
| `tooling/asset-pack/src/tests.rs`                                            | `real_ogg_files_decode_when_the_install_copy_exists`, `a_second_mission_adds_its_assets_and_the_default_plan_is_unchanged` | `return`                                                                                                          |
| `tooling/asset-pack/src/lighting.rs`                                         | `real_caches_equal_the_live_bitmaps`                                                                                       | printed `SKIP` per file; the `checked == 0 \|\|` term passed in require mode with no cache (T-229 validator note) |
| `tooling/trace-capture/src/{scenario,move_checks,mvcapture,event_checks}.rs` | `t005_scenario_file_parses`, `t082_scenario_file_parses`, `t082_action_files_parse`, `original_script_names`               | `return`                                                                                                          |
| `apps/game/src/renderer/body-animation.test.ts`                              | the clip-name test                                                                                                         | `.catch` to an empty buffer, `return`                                                                             |
| `.../effects.test.ts`                                                        | the movie-ticks test, the converter-axis test                                                                              | `if (!existsSync) return`                                                                                         |
| `.../scene-objects.test.ts`                                                  | the converted-assets-in-the-pack test                                                                                      | same                                                                                                              |
| `.../lightning.test.ts`                                                      | the mission-lines test, the thunder-datablock test (its text half)                                                         | same                                                                                                              |
| `.../world-fog-volumes.test.ts`                                              | the cited-`.mis` test                                                                                                      | same                                                                                                              |
| `.../match-statics.test.ts`                                                  | the converted-model check (an `if` inside a test that went on)                                                             | silent half-skip                                                                                                  |
| `apps/game/src/effects/world-emitter-data.test.ts`                           | `every value equals the script` (`test.each`)                                                                              | `if (!scriptPresent) return`                                                                                      |

Not changed, already visible: every `describe.skipIf`/`test.skipIf`/`test.skip` test (about 50 files), every `#[ignore]` test,
type-guard `return`s that follow an `expect(...).not.toBeInstanceOf(Error)` (foliage-placement, movie-wasm, match-statics), and
the Rust tests that only quote `work/` in a citation.

**Found while proving it:** under Bun, `describe.skipIf(...)` still runs the describe body, so `match-statics.test.ts` and
`scene-objects.test.ts` threw `ENOENT` at collection on a checkout without `work/` (two suite errors instead of skips). Their
body reads now wait for `present`.

**Not mine (files the T-233 worker holds), for the orchestrator:** `tooling/sim-derive/src/tests.rs` has four early returns on
missing originals: `native_and_wasm_agree_on_every_tick_of_the_real_world` (line 479, `let (Ok, Ok) ... else { return }`),
`real_originals()` (line 525) whose callers `iceland_derives_and_its_replays_validate` (line 557) and
`check_map_derives_and_validates` (line 640; used by `islands_`, `world_5_` and `world_4_derives_and_its_replays_validate`)
`return`. They need `#[ignore = ...]` and `real_originals` returning a `Result`. `packages/sim/tests/world_5.rs` (all 9 tests
`#[ignore]`d), `apps/game/e2e/run.ts` (not a unit test) and `map-environment.test.ts` (`describe.skipIf`, no early return) need nothing.

**Proof.**

- Gates: clippy `-D warnings --all-targets` on the six crates clean; `cargo fmt --check` clean; prettier on the TS files;
  `tsc --noEmit` for `apps/game`; `pnpm --filter @botzin/dts-to-gltf lint` and `@botzin/game lint` clean.
- With originals, normal run (`cargo test -p botzin-asset-pack -p botzin-dif -p botzin-gft-convert -p botzin-trace-capture
-p botzin-content-import -p botzin-sim --test fluid_mask --lib --test assets`): all `ok`; the 19 converted tests print
  `... ignored, <reason>` (`work/t-255/normal-run.txt`).
- With originals, `-- --ignored`: the same 19 tests, 19 `ok`, 0 failed (`work/t-255/with-originals.txt`).
- Originals hidden by an empty tmpfs over `work/` in a private mount namespace (`unshare -Urm sh -c 'mount -t tmpfs none work && ...'`;
  the real `work/` is untouched, 325 entries before and after), `--ignored --no-fail-fast`: the same 19 tests, 19 `FAILED`, 0 `ok`
  (`work/t-255/hidden-raw.txt`). The plain run lists them `ignored` either way.
- Bun, 7 files touched: with originals `100 pass, 0 fail`; hidden `74 pass, 26 skip, 0 fail, 0 errors`
  (`work/t-255/hidden-bun.txt`; before the collection fix: `16 skip, 2 errors`).
- Completion line: see the next bullet.
- Completion line (`work/t-255/completion2.log`, `pnpm lint -- --continue`, then format, typecheck, test): `format` 0, `typecheck` 0 (44/44), `test` 0 (54/54). `lint` exits 1 on files this task did not touch: clippy `-D warnings` errors in `packages/movie/src/effects_ffi.rs` and `particles.rs` (`chunks_exact_to_as_chunks`, `indexing_slicing`), and in the first run in `packages/ballistics-ref` (`cast_precision_loss`, `manual_midpoint`; `work/t-255/completion.log`); `git status` shows neither crate modified by this task. The six crates this task changed pass clippy `-D warnings`.

### Validation (re-architect Opus, 2026-11-12)

**Verdict: PASS for the inventoried files. One finding left over: `tooling/sim-derive/src/tests.rs` is not done yet, and the oracle's
"every Rust and Bun test" needs it.**

- With originals, plain run: the 19 tests are listed `ignored, <reason>`. With `-- --ignored`: 18 ok and 1 FAILED,
  `content-import every_value_has_an_origin`. The cause is T-230's `236de54` (replicator fields have no origin; see the T-230 entry),
  not this task. Bun, 7 files: 100 pass. Log: `work/t-230-255-val/t255-with.log`.
- Originals hidden (tmpfs over `work/` in `unshare -Urm`, so the real `work/` was untouched; 0 entries inside): with `--ignored`,
  all 19 FAILED and 0 ok. Plain run: 19 ignored. Bun: 74 pass, 26 skip, 0 fail, 0 errors. Log: `work/t-230-255-val/t255-hidden.log`.
  This matches `work/t-255/hidden-raw.txt` and `hidden-bun.txt`.
- **Finding (needs a task):** the early returns the worker listed are still there: `native_and_wasm_agree_on_every_tick_of_the_real_world`
  (`tests.rs:477-480`), `real_originals` (`:525`) returning `Option`, `iceland_derives_and_its_replays_validate` (`:558`) and
  `check_map_derives_and_validates` (`:641`, used by the Islands, world_5 and world_4 tests). They pass with nothing checked on a
  clean checkout.
- **Finding:** `apps/game/src/renderer/world4-sky-texel.test.ts` (`3e60e83`, landed after this task) added a new early
  `return` when `chimneyfire.cs` is missing. The same follow-up should convert it to `test.skipIf`.
- Count nit: 18 tests were converted. The 19th in the proof, `world_4_magma_2_covers_only_the_crater...`, was already `#[ignore]`d.
