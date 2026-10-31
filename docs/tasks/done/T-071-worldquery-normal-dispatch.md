# T-071: WorldQuery hit normal and the armed-impact dispatch point

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** `cast_segment` (or a new `WorldQuery` method) returns the hit point and the unit surface normal, and
  `packages/ballistics-ref` reports the armed impact at `hit + 0.1 × normal`. Replaying the 8 golden shots (T-042 1–3
  in `work/traces/t-042-golden-1a`, T-054 1–5 in `work/traces/t-054-golden-2`) puts every impact within 0.001 world
  units of the recorded `impact` position, and its normal within 1e-4 per component of the recorded normal (the
  `impact … @bin:0x4b2390+args` records). The ballistics-ref tests with `--include-ignored`, the `botzin-sim` tests and `rust-gate negative packages/ballistics-ref` pass. No launch.
- **Attempts:** 1/3
- **Depends on:** T-037 (flight replay; re-architect decision 2026-10-30)

## Objective

Close the ~0.1-unit gap that T-037 left: today the reference returns the raw cast hit because `WorldQuery` gives no
normal. Explosion position, and so splash and push (T-038, T-047), use the dispatched point.

## Notes / evidence

- Armed-hit dispatch: the projectile tick `bin:0x4b5a90` moves to the cast point plus `0.1 * normal` and zeros the
  velocity (`bin:0x4b5fbf`; `research/physics.md` "Terrain collision"). The terrain normal comes from
  `TerrainBlock::castRayI` `bin:0x6160c0` and `getNormalAndHeight` `bin:0x6173a0`, already ported in
  `packages/sim/src/terrain_world.rs`. Check whether the normal is already computed there and only dropped.
- The trait is `packages/sim/src/world.rs:12`; all implementors (`world.rs`, `terrain_world.rs`) and callers
  (`tick.rs`, `rollback.rs`, tests) change together.
- Scope: the terrain only. No unarmed bounce: SingleCannon has `armingTicks 0`, so it never takes that path (T-037
  decision). Interiors and `TSStatic` stay with T-064.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Claude)

- **Tried:** `WorldQuery::cast_hit` returning `WorldHit { t, point, normal }` (`cast_segment` became a default method, so `spawn.rs`, `ballistics-ref` and the tests compile unchanged); `WorldHit::impact_point` = `f32(f32(normal * D) + point)`, `D = 0x3fb999999999a000` (`bin:0x4b5fc3..0x4b5feb`). The terrain returned its normal already (`RayHit`), only the trait dropped it. `StaticHit` gained `normal` (hull plane through the node transform, `bin:0x62f1b7..0x62f1c1`), `StaticsWorld::cast` returns a `WorldHit`. Read `Container::castRay` (`bin:0x5fbff0`) and `TSStatic::castRay` (`bin:0x4e19d0`) with objdump: neither converts the normal to world space, so a static's normal is object-space, as stock.
- **Oracle:** PASS for the `packages/sim` half. `cargo test -p botzin-sim --test impact_golden -- --ignored --nocapture`: all 8 impacts (golden-1a shots 1-3, golden-2 shots 1-5), terrain alone and with the 34 statics. Largest impact error 3.1e-5 units (1a shot 1; rest at most 2.3e-5), largest normal component error below 1e-7 (tolerances 0.001 and 1e-4). `cargo test -p botzin-sim` 99 ok (5 new: `tests/world.rs`), `terrain_golden` 3 and `statics` 4 with `--ignored`, `cargo test -p botzin-dts-collision` 10 ok, `rust-gate negative` see the completion line below.
- **Not done (outside this worker's write list):** the Oracle line also asks `packages/ballistics-ref` to report the armed impact at `hit + 0.1 * normal`; `flight_tick` still uses `cast_segment` and returns the raw point (`FlightTick::Impact`, `UnarmedCollision`). Switching it to `cast_hit` and `impact_point()` is a few lines (see `docs/mail/T-071.md`); `ballistics-ref`'s `--include-ignored` golden test needs it before the whole Oracle can pass. No unarmed bounce (SingleCannon `armingTicks 0`).
- **Learned:** evidence in `docs/research/physics.md` "Terrain collision" (T-071 paragraph) and "Static collision" (Normals). No recorded impact is on a static, so the static normal has binary evidence and synthetic tests, no trace.

### Review fix: 2026-10-30, re-analyst (Claude), attempt 1

- **Tried:** `packages/ballistics-ref` `flight_tick` now calls `cast_hit`; `FlightTick::Impact { point, normal, counter }` reports `hit.impact_point()` (`hit + 0.1 * normal`) and `UnarmedCollision` carries the raw point and the normal. Its golden replay (`tests/golden.rs`) now checks the dispatch position within 0.001 (was 0.5) and the normal within 1e-4 per component.
- **Oracle:** PASS. `cargo test -p botzin-ballistics-ref -- --include-ignored`: the 8 shots replay from their first samples through every tick: impact error 3.1e-5 (1a shot 1), at most 2.3e-5 for golden-2 shots 1-4, 1.14e-4 for shot 5 (215 integrated ticks); normal error below 1e-7; the `botzin-sim` oracle above unchanged. `rust-gate negative packages/ballistics-ref` and the completion line: see the reply.

## Notes (orchestrator, 2026-10-30)

- T-064 added `StaticsWorld`; `StaticHit` returns `t` and the point but no normal. Give statics hits a normal too.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `botzin-ballistics-ref --include-ignored` (8 golden impacts at `hit + 0.1 × normal`, max
  error 1.14e-4 on the 215-tick shot, normals < 1e-7); `botzin-sim --test impact_golden` pass; `rust-gate negative
packages/ballistics-ref` 9/9. Static normals are object-space as in the original (`bin:0x4e19d0`, `bin:0x5fbff0`);
  no recorded impact on a static yet (T-072).
