# T-243: Water citations fixed; one fluid-mask fixture checks the renderer and the sim

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when a shared per-map fixture (accepted blocks of every water block of the nine terrain maps, derived
  from the `.ter` and the content by the Rust `fluid_mask.rs`) is read by a `water-mask.ts` test that asserts equality,
  and the citations below are corrected; tests and the completion line pass.
- **Attempts:** 1/3
- **Depends on:** T-226, T-227

## Objective

Keep what the bot feels (sim) and what is drawn (renderer) on one rule, and fix the T-226 validator's citation notes.

## Done when

- [x] Shared fixture, Rust writes it, TS test reads it
- [x] Specular-mask transform cited as `bin:0x6089bb..0x6089f1` (`glRotatef(30)`, `glScalef(0.2)`, `UV1`, mask handle
      `[esi+0x128]`) in `water.ts`, `water-liquid.ts` and `research/sky-water.md`, not `0x609076..`
- [x] Nine-period tiling cites `bin:0x607610..0x6077c8` in `water-mask.ts`
- [x] ~~The lava camera filter in `water-liquid.ts` labelled `HYPOTHESIS`~~ Obsolete: T-246 found `GameRenderFilters` (`bin:0x4841d0`,
      `tasks/done/T-246-underwater-filter-from-binary.md`); the header already cites it and `submergedFilter`'s comment now does too, so no label is added

## Notes / evidence

- T-226 validation entry in `tasks/done/T-226-water-blocks-liquid-types.md`.
- T-229 attempt 2 (2026-11-11) read `+0x508` = 1024.0 on Magma_1, Magma_2 and swamp_water (world_5 too): drop the
  `HYPOTHESIS` at `packages/sim/src/fluid_mask.rs:41-42` and cite `research/player-water.md`, "T-229 attempt 2" (no value
  change). What writes 1024.0 over the constructor's 2048.0 is untraced.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Fixture:** `packages/game-schema/fixtures/fluid-mask.nine-maps.json` (nine maps of `content.mvp.json`, 10 water blocks; `deadcolony` has none): per block the name, `squareX0/Y0`,
  `squaresX/Y` and one `0`/`1` string per block row. Written by the Rust test `the_shared_fixture_holds_every_water_block_the_sim_builds` (`packages/sim/tests/fluid_mask.rs`) from
  `TerrainWorld::from_content` (the live sim's masks) over each map's `.ter` under `work/assets/data/missions/` with `BOTZIN_WRITE_FIXTURE=1`; without the variable the same test
  compares the committed file with the rebuilt masks (`serde_json::Value` equality) and returns early when a `.ter` is not unpacked. New sim accessor `FluidMask::accepted_rows`.
  The fixture holds only derived mask bits, no original bytes.
- **TS test:** `water-mask.test.ts`, new `describe('the sim and the renderer share one rule ...')`: the fixture holds the nine maps and the same block names as `readMapWaters`; for each map
  `fluidAcceptedBlocks(heights, water, fixture.squareSize)` equals the fixture's origin, size and rows (28 pass in the file, 0 fail; skipped per map when its `.ter` is missing).
  Mutation (`work/t-249-254-243/mut243.log`): `world_4` `Magma_2` row 0 changed from `10` to `01` in the fixture -> `(fail) ... world_4: fluidAcceptedBlocks equals the sim's accepted blocks`
  (`Expected - 1 / Received + 1`); the fixture was restored byte for byte (`cmp`).
- **Citations:** specular-mask transform now `bin:0x6089bb..0x6089f1` (`glRotatef(30)` `0x6089bb..0x6089d7`, `glScalef(0.2)` from `0x721f8c` `0x6089dd..0x6089f1`, `UV1`, mask handle `[esi+0x128]`)
  in `water.ts`, `water-liquid.ts` and `docs/research/sky-water.md` (the T-226 validator's evidence); nine-period tiling `bin:0x607610..0x6077c8` (setup `bin:0x607520`) in `water-mask.ts` `tiledCells`.
  The `sky-water.md` "not modelled" line the validator called stale is already gone.
- **`+0x508`:** `fluid_mask.rs:41-42` no longer says `HYPOTHESIS`; it cites `docs/research/player-water.md`, "T-229 attempt 2" (1024.0 on `Magma_1`, `Magma_2`, `swamp_water`, `Acid`; the writer of 1024.0 over
  the constructor's 2048.0 stays untraced, noted there). No value change.
- **Gates:** Rust `rustfmt` on the two touched files, `cargo clippy -p botzin-sim --all-targets -- -D warnings` clean, `cargo test -p botzin-sim --test fluid_mask` 8 pass, 1 ignored (the old `world_4` one);
  eslint, prettier, game typecheck clean, 54 renderer tests across the six touched suites pass (`work/t-249-254-243/fix2.log`, `rustfix` run). I did not run the full task-completion line (other workers' files are mid-edit).

### Validation (re-architect Opus, 2026-11-12)

- **Verdict: PASS** on the fixture, test and citation checks. The full completion line was not re-run: the launcher scoped it out, and the tree holds other
  workers' uncommitted edits.
- **Rust:** `cargo test -p botzin-sim --test fluid_mask` (heavy lock, `MemoryMax=16G`, `CARGO_BUILD_JOBS=4`): 8 pass, 1 ignored (`work/t-249-val/t243-cargo.log`).
  All nine `.ter` files (`Islands`, `deadcolony`, `iceland`, `metalworld_2`, `swamp`, `world_1`, `world_3`, `world_4`, `world_5`) are present under
  `work/assets/data/missions/`, so the compare path ran on all nine maps. It did not return early.
- **Regeneration without touching the committed file:** a scratch crate (`work/t-249-val/regen/`, the body of `fixture_value` and a different output path)
  rebuilt the fixture into `work/t-249-val/fluid-mask.regen.json`. It reports `maps: 9; equal to committed (serde Value): true`, and after prettier it is
  byte-identical to `packages/game-schema/fixtures/fluid-mask.nine-maps.json` (`work/t-249-val/t243-regen.log`).
- **TS:** `water-mask.test.ts`: 28 pass, 0 fail (`t243-ts-current.log`). Mutation on a scratch copy of the fixture (`world_1` `River` row 0, first `1` set to `0`):
  `(fail) ... world_1: fluidAcceptedBlocks equals the sim's accepted blocks`, 27 pass 1 fail (`t243-ts-mutation.log`). A missing fixture exits 1 (`t243-missing-fixture.log`).
- **Citations:** the specular-mask range `0x6089bb..0x6089d7` / `0x6089dd..0x6089f1`, `0x721f8c`, `[esi+0x128]`, `0x6088f8` and the tiling `0x607520`,
  `0x607610..0x6077c8` match the T-226 validation entry (`T-226-water-blocks-liquid-types.md:58-59`). No stale `0x609076` citation is left; `sky-water.md` names it only as the old range.
  `submergedFilter` cites `bin:0x4841d0` (T-246). The `fluid_mask.rs` comment matches `docs/research/player-water.md:180-196` (1024.0 on the three blocks
  and `Acid`; the writer stays untraced). No new disassembly was needed.
- **Derived data:** the fixture holds only block names, integer square origins and sizes, the square size, and `0`/`1` accept strings that the sim
  computes. It contains no `.ter` bytes, consistent with `content.mvp.json` and the other fixtures there.
- **Findings:** (1) in a checkout without the `.ter` files, the Rust test reports `ok` (an early `return Ok(())`) and the TS cases skip, so CI proves
  nothing there. This is a known property of the work-dependent tests, but the Rust one is silent where `#[ignore]` would say so. (2) The TS test takes
  `squareSize` from the fixture rather than the content; the Rust side writes it from the content, so this does not weaken the check today.
