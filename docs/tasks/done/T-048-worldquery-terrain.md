# T-048: WorldQuery on world_1's terrain

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** a Rust `WorldQuery` over `world_1.ter` (via the T-014 crate) answers segment casts and ground height; the impact points of T-042's golden traces are reproduced within 0.5 world units; `rust-gate negative` passes
- **Attempts:** 1/3
- **Depends on:** T-014, T-042

## Objective

ADR 0011's collision seam for the MVP.

## Notes / evidence

ADR 0011, `packages/game-schema`, `research/game-rules.md`, `research/physics.md`. Rules and values come only from the
original's code and data (AGENTS.md). Log through `botzin-log` (`architecture/logging.md`).

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** decompiled the terrain ray cast in `botzin.patch.exe` with REA/Ghidra and ported it. `bin:0x6160c0` is
  `TerrainBlock::castRayI`, `bin:0x614f80` is `castRayBlock`, `bin:0x6173a0` is `getNormalAndHeight`, `bin:0x5729d0` is
  `PlaneF::intersect`: all stock TGE (compared with `vendor/tge14/.../terrain/terrCollision.cc`, `terrData.cc`, structure only),
  except that the binary has no `mTile` test. Wrote `TerrainWorld` (`packages/sim/src/terrain_world.rs`) over
  `botzin-terrain::Terrain`: a flat square-by-square walk in place of the quadtree (same squares, same `t` ranges, same
  culling), the vertical-segment branch, `ground_height`, holes from `emptySquares` runs, periodic tiling. Added
  `ground_height(x, y)` to `WorldQuery` (`MissionAreaWorld` none, `FlatWorld` the plane). Replay test
  `packages/sim/tests/terrain_golden.rs` reads golden-1a, integrates one ballistic tick from the last recorded tick
  (`botzin-ballistics-ref`) and casts last -> next over `world_1.ter` at `(-1024, -1024, 0)`, `squareSize 8`.
- **Result:** PASS. Per-shot impact error against the recorded dispatch point: shot 1 `0.10001`, shot 2 `0.10000`,
  shot 3 `0.10000` world units raw (bound 0.5). The 0.1 is the dispatch offset `hit + normal * 0.1`
  (`bin:0x4b5fbf..0x4b5feb`, `double[0x71c838] = 0x3fb999999999a000`); with it the errors are 3e-5, 0, 0 and the hit normals
  match the dispatched ones to 1e-6. All earlier flight segments miss. `cargo test -p botzin-sim`: 69 unit tests (11 new:
  split rule, each split's triangles, grid edges and tiling, a 100-unit cliff and two-sided casts, holes, degenerate input,
  400-segment surface consistency, purity, the trait) native and wasm32; `terrain_golden` 3 passed with `-- --ignored` (it
  reads `work/`, so it is `#[ignore]`d like `packages/terrain/tests/assets.rs`); `rust-gate negative packages/sim` PASS 9/9.
- **Evidence the split rule is right:** it is not in the binary (set when the grid map is built). Stock `buildGridMap` gives
  `((x ^ y) & 1) == 0` at level 0 (`terrData.cc:1552`); flipping the parity makes shot 1 miss, so the data confirms it.
- **Learned:** the original cast is two-sided; a hole is skipped by a ray only in the primary block, while the height query
  masks first; `emptySquares` in `world_1.mis` decode to one square at (160, 133) and three runs of six squares at x 130..135,
  y 196..198; the recorded impact is `hit + 0.1 * normal`. Details in `docs/research/physics.md`, "Terrain collision".
- **Not done / left:** `Split45` rule is stock, unverified in the binary's `buildGridMap` (`HYPOTHESIS`, data-confirmed on
  three shots on one slope); statics and interiors are not in this world (`TSStatic`s of the mission would need DTS
  collision); `inside_mission_area` stays the `HYPOTHESIS` rectangle (`bin:0x727a14` not read); the content pack has no
  `squareSize`, `position` or `emptySquares`, so the caller supplies `TerrainPlacement` (see `docs/mail/orchestrator.md`).
- **Next:** orchestrator: review, move to `done/`.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `terrain_golden -- --ignored` 3 passed (golden-1a impacts within 0.1 units, which is the
  engine's own `hit + normal * 0.1` dispatch offset, `bin:0x4b5fbf..0x4b5feb`; 3e-5 without it); `botzin-sim` 69
  tests pass; `rust-gate negative packages/sim` 9/9. Square split rule taken from stock (`HYPOTHESIS`, confirmed by
  the data). Follow-up T-058: terrain placement fields in the content schema.
