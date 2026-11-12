# T-228: Interior (DIF) collision in the sim

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when the sim collides bots, projectiles and spawn casts with `InteriorInstance`s (position, rotation, scale) read
  from the original DIF's collision data (hulls and the structures `castRay` and the player sweep use), as a
  `WorldQuery`; Rust tests against values from the decompiled interior code and the parsed DIF; `sim-derive` derives and
  validates interior data (INV-NET-010); `world_1` and `iceland` hashes unchanged.
- **Attempts:** 1/3
- **Depends on:** T-012 (the DIF parser)

## Objective

Give the sim interior collision so the three interior maps are playable: spawns on metalworld_2 and world_2 stand on
interiors. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [x] Interior collision data from the parsed DIF (no regenerated hulls)
- [x] `WorldQuery` for interiors: polygons, faces, cast, ground height; scale supported
- [x] Spawn placement (`game.cs:620` mask includes `InteriorObjectType`) and coverage casts
- [x] `sim-derive` record and validation

## Notes / evidence

- No sim task existed for this; T-012 covers render geometry only. `research/asset-formats.md:298`: the engine keeps
  the original DIF for collision. Stock `interior/interiorInstance.cc` for comparison only.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Approach.** Read the original's interior collision in `work/t-183/botzin.patch.exe` (REA/Ghidra) and ported it over the
  parsed `botzin-dif` tables; no hull is regenerated. Findings and addresses: [`research/interior-collision.md`](../../research/interior-collision.md).
  `InteriorInstance::InteriorInstance` `0x58be60` (type mask `0x4000009`: Interior, Static, StaticRendered), `castRay`
  `0x588c30` (stock BSP `castRay_r` `0x580070` through `Interior::castRay` `0x580730`, then **`mTransformPlane` on the
  normal**, `0x5a7810`, as Marble Blast's, unlike stock 1.4), `buildConvex` `0x58ad70` with `getIntersectingHulls`
  `0x5809e0` (16 x 16 coordinate bins, hull boxes) for the player sweep, `Container::castRay` `0x5fbff0` (object space, scale
  division), `whichSide` `0x572960` (+-0.005), `intersect` `0x5729d0`. `InteriorConvex::getPolyList` was not decompiled
  (`HYPOTHESIS`: stock).
- **Ported.** `packages/sim/src/interior_world.rs` (`InteriorCollision`, `InteriorObject`: BSP cast, hull polygons in world
  space, scale, derived `BZIC` document) and `StaticsWorld` (casts, coverage, polygons, ground height, `ShapeLibrary` routes
  `.dif` keys). Content: schema v8 `maps.<map>.interiors[]` from `content-import` (generic, no per-map code; `world_1` and
  `iceland` JSON unchanged), schema and fixture regenerated. `dts-collision` exports its placement math.
- **Phase B (new files only; `tooling/sim-derive/src/tests.rs` untouched).** `interior.rs` (`derive_interior`, `verify_interior`),
  `interior_tests.rs`, wiring in `docs.rs` (`blob_keys`, routing), `cli.rs` (`--interiors-dir`), `lib.rs`.
- **Results (PASS).** Committed: 12 unit tests (`packages/sim/src/tests/interiors.rs`: BSP cases, flipped plane, placement,
  non-uniform-scale normal, hull strings, world query, derived document round trip). `--ignored` on `work/`:
  `packages/sim/tests/interiors.rs` 7/7 (hull polygons = surfaces in all 7 files; BSP vs brute-force surface intersection
  1594 to 1600 of 1600 rays per file, `platform.dif` 1600/1600 to 7e-7; 14/14 `metalworld_2` spawns on interiors; scaled `bda`
  at 0.5; rotation checked against an independent `f64` formula; bots stand 200 ticks over 16 seeds); `sim-derive`
  interior tests 7/7 including full 4000-tick matches on `metalworld_2` and `deadcolony`, native and `.wasm` peers equal at every
  tick, both validators accept. `cargo test -p botzin-sim -p botzin-dts-collision -p botzin-game-schema -p botzin-content-import
-p botzin-dif -- --include-ignored` all green (`iceland`, `islands`, `world_4`, `world_5`, goldens unchanged); `sim-derive` and
  `validator` suites 18/18 after rebuilding `packages/sim/dist/botzin_sim.wasm` (the shipped module rejected the new field).
  Lint (clippy `-D warnings`, native and wasm32) clean for sim, dts-collision, game-schema, content-import, sim-derive.
- **Open.** (1) Shell blob builder `apps/game/src/match/shape-blob.ts` does not yet add the interior keys (TypeScript shell,
  not edited). (2) `tooling/sim-derive/src/tests.rs` phase-B hook-up (a `metalworld_2` case in `check_map_derives_and_validates`
  style; `interior_tests.rs` already covers the same checks). (3) `world_2` (`spacemap.dif`) needs T-239 for terrain-less maps.
  (4) Opus validator re-run.

### Validation (re-architect Opus, 2026-11-12)

- **Verdict: PASS.** `cargo test -p botzin-sim -p botzin-dif -p botzin-sim-derive -- --include-ignored` all green: sim unit
  321, `tests/interiors.rs` 7/7, `sim-derive` 20/20 including the `interior_tests` 4000-tick `metalworld_2` and
  `deadcolony` native/wasm replays (log `work/t-012-228-val/cargo-test.log`; the tree also held another task's uncommitted
  `sim-derive/src/tests.rs` and `sim/tests/world_5.rs`).
- **world_1 / iceland hashes, against a pre-change build.** `git archive 9141857^` into `work/t-012-228-val/pre/`, and the
  same scratch probe (`work/t-012-228-val/probe-{pre,post}`: 4000-tick scripted shooting matches, 3 seeds per map, each
  tree's own content fixture) printed identical final hashes and per-tick hash folds on both maps
  (`hash-pre.log` = `hash-post.log`). `content.mvp.json` in `9141857` is not only the version bump: it also adds
  `interiors[]` to `deadcolony` and `metalworld_2`. The `world_1` and `iceland` blocks are untouched. No stored hash
  constants exist (`snapshot.mvp.json`, goldens), and the golden tests pass.
- **Addresses (REA/Ghidra) confirmed:** `0x58be60` sets `this[10] = 0x4000009`; `0x5fbff0` uses the world-to-object matrix
  (`+0xdc`), divides by the scale (`+0x11c`), calls vtable `+0x8c`, keeps a hit only when `t` is strictly smaller, then
  interpolates; `0x588c30` calls `0x580730`, then `0x5a7810(mObjToWorld +0x9c, scale +0x11c, (n, 0))`; `0x580730`
  computes `t` with the `1e-6` double at `0x73bd10`; `0x580070`: the nine side codes, the on/on non-leaf rule and the
  solid-leaf normal rules match `cast_node` line for line; `0x572960` uses `+-0.005f` (`0x73b9e0`/`0x73b9dc`); `0x58ad70`
  checks the `0x10000` vehicle mask and calls `0x5809e0`; `0x5809e0` uses 16 x 16 bins with floor/ceil clamped to 0..16,
  a per-hull search tag and the inclusive box test, all matching `interior_world.rs`.
- **99% seam threshold.** This is acceptable as a secondary check, not as the oracle. The port walks the original's own
  BSP with the original's rule, so a ray where the brute-force surface test disagrees is a limit of that second model
  (edge tolerance 1e-3 on an unnormalised cross product) and not a divergence from the original. The disagreeing rays
  (up to 6 of 1600 on `bdb`) were not classified one by one, so "seam graze" stays a `HYPOTHESIS`.
- **Ground height `HYPOTHESIS`.** It is harmless to match results: no sim rule calls `ground_height`; only
  `scenario.rs` and the `flight.rs`/`player_move.rs` forwarders do.
- **Open items are outside this oracle.** `shape-blob.ts` interior keys are shell wiring that T-237's oracle
  (`?map=metalworld_2` starts) needs, but no task names it yet. `world_2` belongs to T-239.
- **Minor.** `SEEN_HULLS = 256` overflows silently: past 256 distinct hulls a hull can be emitted twice, which the
  original's search tag never does. Only player-sized queries reach it today.
