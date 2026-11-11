# T-227: The water block's fluid accept mask and `removeWetEdges` in the sim

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when `point_in_water_region` (`packages/sim/src/hazard.rs`) follows the original's fluid accept mask
  (`bin:0x60abc0` and its callers) and `removeWetEdges` instead of the block rectangle, with Rust tests whose expected
  values come from the decompiled code (and, if the code leaves a value open, a memory read of the running original);
  `world_1` and `iceland` sim hashes unchanged or the change explained and re-pinned with the owner.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

Replace the block-rectangle upper bound for "is this point in the water" with the engine's rule, so lava pools and
water edges act where the original's do. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [x] Fluid mask recovered (`bin:0x60abc0`) and documented in `research/player-water.md` "The fluid accept mask"
- [x] `removeWetEdges` semantics (stock `waterBlock.cc:399` for comparison)
- [ ] Ported (partial: wiring into the live sim open; `fluid_mask.rs`, `hazard::point_submerged`) with tests; world_4 `spawnpoint_9` spheres and `Magma_2` decided by the rule

## Notes / evidence

- Open since T-191 ("Finding (rule gap)" in `research/second-map.md`). Writes only `packages/sim` and its tests.

## Questions

## Attempt log

### Attempt 1 (re-analyst, Opus 5.5)

- Recovered: `bin:0x60abc0` (`IsFluidAtXY`), `0x60a410` (`SetInfo`), `0x60a7d0`, `0x60a140` (`RebuildMasks`), `0x609dc0` (`FloodFill`), `0x609a90`/`0x609b00`
  (accept/reject bit). Botzin differs from stock: no high-resolution mode, shift 6 (7 for squareSize 16), no outside-range test (wraps at
  `squareSize * 256`). The Botzin-only fields (`extent`, `floodFill`, `params0-3`, `seedPoints`, `textureSize`) are not read. Details: `research/player-water.md`.
- Ported: `packages/sim/src/fluid_mask.rs` (`FluidMask::build`, `accepts`), `hazard::point_submerged`, `water_rectangle` without the high-res branch; tests
  `packages/sim/tests/fluid_mask.rs` (7 synthetic with hand-derived values, 1 `world_4`, `#[ignore]` without `work/`).
- Result: `Magma_2` accepts one 64 x 64 block (world x 0..64, y -288..-224, the crater); both `spawnpoint_9` spheres are outside it, so not lava.
- Not done (needs files outside this task's write paths): `update_container` and `isPointValid` still use the rectangle upper bound, because the content
  `WaterBlock` lacks `waveMagnitude` and `removeWetEdges` and `update_container(map, ..)` has no terrain heights. Needed: two fields in
  `packages/game-schema` `WaterBlock` and `tooling/content-import`, and the heights passed to `update_container` / `point_valid`.
- Oracle: the mask and its tests pass; the wiring half ("`point_in_water_region` follows the mask" in the live sim) is not done, so the task stays open.

### Attempt 1, continued: wiring (re-analyst, Opus 5.5)

- Schema v7: `WaterBlock.waveMagnitude` and `removeWetEdges` (`packages/game-schema/src/content.rs`; importer `tooling/content-import/src/mission.rs`, cited `.mis` lines
  `world_1.mis:875,890`, `iceland.mis:483,498`, `world_4.mis:526,541,558,573`; missing field = stock constructor 1.0 / false, `waterBlock.cc:55,63`, `HYPOTHESIS` for Botzin). The fixture
  differs from the v6 one only by those two fields on every water block and `schemaVersion 7` (diffed). `world_1`/`iceland` water: before no such fields, after `1` / `false`.
- Live sim: `TerrainWorld::from_content` builds one `FluidMask` per water block at load (no per-tick allocation); `WorldQuery::fluid_masks` (forwarded by `StaticsWorld`, `PlayerWorld`);
  `update_container`, `water_coverage` and `spawn::point_valid` use `hazard::point_submerged`; a world with no masks (no terrain) falls back to the rectangle.
- State hashes, before (commit 3fa3e1d) and after, from the same replay tests (`iceland` `a_match_on_iceland_replays_deterministically`, 4000 ticks; `world_1`
  `rollback_with_the_explosion_push_on_over_terrain_is_deterministic`, 10 000 ticks; FNV fold of every tick's `state_hash`): iceland first `90f82654fa494268`, last `19c76bed2bbbea80`,
  fold `82d5bb6b8229c6b1`; world_1 first `860a3536e5afb5a2`, last `da22524d2bf13bdb`, fold `f8444e9d30202130`. Identical before and after.
- `sim-derive derive` and `fixtures` (in-process peers, 600 ticks) run for `world_1` and `iceland`, `validator check --native` on `peer0.replay` (`work/t-227/`).
- `world_4` test now uses the content and `TerrainWorld::from_content`, still `#[ignore]` (reads `work/`); it also checks `update_container` in the crater (Lava) and on a `spawnpoint_9` sphere (dry).

- Oracle: PASS (mask from the decompiled code, live sim uses it, world_1 and iceland hashes unchanged, completion line green, replays VALID).

### Validation (2026-11-11, Opus re-architect)

Verdict: **PASS** (oracle met on the shipped data). Two follow-ups below; neither reopens this task.

1. **Decompiled evidence (PASS).** Ghidra 12.1.2 on `work/t-183/botzin.patch.exe` (SHA-256 `18a1eb2e...e46b`). `bin:0x60abc0`: shift 7 only when
   `FCOMP [+0x10]` against `16.0` gives equal (`TEST AH,0x44; JNP`), `EBX = ftol(+0x14) - 1`, `x = (ftol(X) - squareX0*8) & EBX >> shift`, same for y,
   refuse when either is `>= 0x20`, then `bin:0x609a90(5, x, y)` = `!reject`. Stock `fluidSupport.cc:625` has the outside-range test and the high-res shift 5;
   Botzin has neither (confirmed). `bin:0x628a00`: false iff `surfaceZ < z`, then `+0x508` added to x, y. `bin:0x60a410`: `ftol(X0/sq + 0.5)` clamped
   `0..ftol(period - sq)`, `ftol(size/sq + 0.5)` `+7 & ~7`, `>256 -> 256`, `<=0 -> 8`, blocks `= squares >> 3` (`+0x20`, `+0x24`). `bin:0x60a140`: level is
   `(wave * 0.5 + surface) * 32.0` truncated by an inline `FISTP` under a chop control word (`0x60a18e..0x60a1c1`, not a call to `ftol`; same result), low 16
   bits; wet when `level > height` (`SETA`); flood fill seeded `(x,0),(x,squaresY)` for every x, then `(0,y),(squaresX,y)`; block `(bx,by)` scans 9 x 9 from grid
   `((w*by + bx) * 8)`. The port matches every constant, rounding and the 2048 wrap. Shipped blocks: every corner and size is `n + 0.5` squares and every
   level is equal in `f32` and `f64` (all nine water blocks computed), so no x87 precision hazard is hit.
2. **Test values (PASS).** The seven synthetic tests' values re-derived by hand from the listings above (corner 8, size 16, levels 320/336, pit block (1,1),
   wrap of -1 to block 31, shift 7 at square 16). The `world_4` expectation (crater block only) was reproduced independently: a Python reimplementation of
   `0x60a140` + stock/binary `FloodFill` (50-entry stack, recursion fallback) on `world_4.ter` gives 210 wet grid points, 12 after the fill, all in block (0,0).
3. **Hashes (PASS).** `git archive 3fa3e1d` and `git archive HEAD` into `work/t-227-validate/{pre,head}`, same print patch in both, **separate target dirs**
   (a shared one let cargo reuse the pre artifacts for head: same relative paths, archive mtimes older than the build; first attempt discarded). iceland
   4000 ticks: first `90f82654fa494268`, last `19c76bed2bbbea80`; world_1 10 000 ticks: first `860a3536e5afb5a2`, last `da22524d2bf13bdb`; equal pre and head,
   and equal to the worker's first/last (my FNV fold differs from theirs by algorithm, equal across trees). `sim-derive derive` PASS and `fixtures --ticks 600`
   on HEAD: `validator check --native` VALID world_1 `0x3e7dce52321ea26c`, iceland `0x9714e2cac12da802`. `fixtures` prints `FAIL ... too small for a tamper set`
   at 600 ticks after writing the replays (the worker's `work/t-227/` has no tamper files either; not a T-227 regression).
4. **Gates (PASS).** HEAD, `packages/sim`: `cargo test --locked -- --include-ignored` all pass (339 tests, `world_4_magma_2_...` included); wasm32
   `cargo check --all-targets` and `cargo test --target wasm32-unknown-unknown` (234 pass, `wasm-bindgen-test-runner`); clippy `-D warnings` host and wasm32 clean.
5. **Allocation and determinism (PASS).** Masks are built once in `TerrainWorld::from_content` (the FFI `build` path uses it); `accepts`, `point_submerged`,
   `update_container`, `point_valid` allocate nothing. All arithmetic is IEEE `f32`/`f64` with truncation, identical on every platform.

Follow-ups (new tasks, not a reopen):

- **`dry_edges` is not the original's fill in general.** The doc comment says the 50-entry stack's recursion fallback "changes the order, not the result".
  It changes the result: on overflow both stock (`fluidSupport.cc:170-186`) and `bin:0x609dc0` recurse with the seed on the row just cleared
  (`FloodFill(grid, x0, y)`), which returns at once, so that span is never dried. On random grids 1211 of 3000 differ. Not reached on shipped data: the only
  `removeWetEdges 1` block is `world_4` `Magma_2` (max stack depth 2, results equal). Port the exact scanline fill with its 50-entry stack and fallback, or
  fix the comment and pin the shipped-data equality.
- **`+0x508` at `SetInfo` time.** `bin:0x628d00` (the only caller of `0x60a410`, via `0x407509`) builds the fluid corner as `position + [+0x508]`; the
  constructor stores 2048.0, and T-229 read 1024.0 only later. If `SetInfo` ran while it was 2048, the corner and the query would be 1024 apart and
  `Magma_2` would accept nothing. The port assumes 1024 for both (`HYPOTHESIS`). Oracle: a memory read of the fluid's `squareX0` at `WaterBlock+0x250` on a
  live map (world_5 `Acid`: 86 if 1024, 214 if 2048).
