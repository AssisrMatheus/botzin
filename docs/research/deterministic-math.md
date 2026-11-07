# Deterministic sim math (T-139)

The sim calls no platform libm. Every function IEEE 754 does not round exactly goes through `botzin_sim::dmath`, which
calls the pure-Rust `libm` crate 0.2.16 (MIT, a port of musl's libm; software, no `unstable-intrinsics`, so no host
instruction or CRT is involved). Used: `sin`, `cos`, `acos`, `asinf`, `atan2f`, `hypotf` (f32 and f64 forms). Exactly
rounded and left alone: `sqrt`, `floor`, `mul_add`, `abs`, `+ - * /`.

- **Call sites moved:** `muzzle_rig.rs` (slerp), `flight.rs` (aim, muzzle), `action.rs`, `player_cast.rs`,
  `player_move.rs` (`surface_cos`), `player_physics.rs`, `damage_model.rs` (two), `render.rs` (projectile pose) in
  `packages/sim`, and `placement.rs` (static rotation) in `packages/dts-collision`. `packages/terrain` `foliage*.rs`
  uses `sin`/`cos`/`powi` but the sim never calls it (visual scatter), so it is not covered.
- **Guard:** per-crate `clippy.toml` in `packages/sim` and `packages/dts-collision` (`disallowed-methods`, denied
  through `clippy::all`; checked to fire on `f32::sin`), plus the text test `dmath::tests::sim_side_sources_avoid_platform_libm`.
- **Proof:** `tooling/sim-derive` test `native_and_wasm_agree_on_every_tick_of_the_real_world` records the real world
  (`world_1.ter`, 18 750 ticks) with native peers and with `.wasm` peers (`wasmtime`): all 2 x 18 750 per-tick hashes
  equal, and the `.wasm` validator accepts the native replays. Skipped without `work/assets`.
- **Golden:** `GOLDEN_HASH_10000` unchanged (`0xf308_ce6d_f568_66f1`); every sim golden passes. Browser results do not
  change because `wasm32` std already links the same musl-derived code (HYPOTHESIS: same algorithms; the native-vs-wasm
  test is the evidence).
