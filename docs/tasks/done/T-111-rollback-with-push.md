# T-111: Rollback determinism test with the explosion push on

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** PASS when a 10 000-tick rollback/determinism test in `packages/sim` runs with the explosion impulse on
  over `TerrainWorld` (world_1 terrain) and asserts the same hash under rollback as without it, and
  `cargo test -p botzin-sim -- --include-ignored` passes.
- **Attempts:** 1/3
- **Depends on:** T-106.

## Objective

T-106's review: `sync.rs` now sets the explosion impulse to 0 on `FlatWorld` (no collision model there), so rollback
with knockback is no longer covered.

## Done when

- [x] Rollback with push covered on world_1 terrain; tests pass

## Notes / evidence

`docs/tasks/done/T-106-image-moving-state.md` ("Review").

## Questions

## Attempt log

### Attempt 1: 2026-10-31, re-analyst (Sonnet)

- **Tried:** new `packages/sim/tests/rollback_terrain.rs` (`#[ignore]`, reads `work/assets/data/missions/world_1.ter` like
  `tests/statics.rs`). It plays 10 000 ticks of the 2-client match over `TerrainWorld::from_content` with
  `SingleCannon` ammo 100 (as `rich_content`) and the explosion impulse left at its content value (asserted > 0),
  `BallisticFlight`, a per-turn aim. It asserts: reference run has >= 10 explosions, >= 1 damage, bots with velocity, and a
  bot `Moving`; the same match with `radius_impulse = 0` has other hashes (the push is exercised); `sync_test` (rollback 1
  tick every tick) gives the reference's 10 000 hashes; a second run gives the same hashes and events.
- **Oracle:** `BOTZIN_T081_TRACE=work/traces/t-081-run2 cargo test -p botzin-sim -- --include-ignored`: PASS (every
  suite). The new test: 33 explosions, 32 damage events, 517 ticks with a `Moving` flag. No nondeterminism found, so no
  `packages/sim/src` change; no existing assertion touched.
- **Result:** PASS.

## Closed (2026-10-31, orchestrator)

PASS on re-run: `cargo test -p botzin-sim --test rollback_terrain -- --include-ignored` ok (10 000 ticks with the
explosion impulse on over world_1 terrain; rollback-every-tick, no-rollback and repeat runs hash-identical; 33
explosions exercised). No sim change was needed.
