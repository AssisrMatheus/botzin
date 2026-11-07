# T-139: Bit-identical sim math on every platform

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the sim takes every transcendental and rounding function (`sin`, `cos`, `acos`, `atan2`,
  `sqrt` where not IEEE-exact, `pow`, `exp` and so on) from one pure-Rust implementation compiled the same way on every
  target, never the platform libm (a lint or test fails if `f32`/`f64` methods that call platform libm are used in
  `packages/sim`); (2) T-135's divergence is gone: the real-world replay re-simulated natively and as `.wasm` gives
  identical per-tick hashes for all 18 750 ticks (the case that first differed at tick 3 980); (3) `GOLDEN_HASH_10000`
  is unchanged, or its change is explained and every golden is re-recorded in the same commit; (4) the completion
  line exits 0.
- **Attempts:** 1/3
- **Depends on:** T-135

## Objective

Make the sim bit-identical natively and as WebAssembly, so a native dedicated server or validator agrees with
browser peers (INV-NET-002, INV-NET-006; AGENTS.md "Rewrite freely, keep the logic": equal inputs give equal outputs
on every platform). T-135 found the native and `.wasm` sims differ in the last bit at tick 3 980 of the real world, in
a shot's `Releasing` phase, probably through platform `sin`/`cos`/`acos`.

## Done when

- [x] Oracle items 1-4

## Notes / evidence

`docs/research/headless-resimulator.md` (T-135) and its test `row_c_runs_the_shipped_sim_wasm_by_hash`. Compare at
least two candidates (for example the `libm` crate, `micromath`, a port of the original's own math) in the Attempt
log; the original's x87 results are the reference only where the sim already cites them.

## Questions

## Attempt log

### Attempt 1 (re-analyst, Sonnet)

- **Candidates:** (a) `libm` 0.2.16 crate (MIT, pure Rust, musl port, already in Cargo.lock; wasm32 std's
  `compiler_builtins` links the same musl-derived code, so browser results stay put); (b) `micromath` (approximations,
  ~1e-3 error, would change every golden: rejected); (c) a hand port of x87 `fsin`/`fcos` (the original's own math,
  not needed: the sim cites x87 only for rounding, and no oracle covers trig bit-exactness against the original).
  Chose (a).
- **Change:** `packages/sim/src/dmath.rs` (new), 10 call sites moved, `libm` dep in `packages/sim` and
  `packages/dts-collision`, per-crate `clippy.toml` in both, integration tests in `packages/sim/tests` use `dmath`.
  Crates touched: botzin-sim, botzin-dts-collision, botzin-sim-derive (test). Cargo.lock: libm added as a dependency edge.
- **Result:** native-vs-wasm test `native_and_wasm_agree_on_every_tick_of_the_real_world` passes (release, 14 s);
  all `botzin-sim` and `dts-collision` tests pass, `GOLDEN_HASH_10000` unchanged. Details:
  `docs/research/deterministic-math.md`.

### 2026-11-07 orchestrator: closed

PASS. Re-checked: `cargo test -p botzin-sim-derive --release native_and_wasm_agree` passes on the real world
(`work/assets` present; all 2 x 18 750 per-tick hashes equal; the `.wasm` validator accepts native replays);
`cargo test -p botzin-sim`: 180 passed; `GOLDEN_HASH_10000` unchanged. Library: `libm` 0.2.16 (MIT, pure Rust,
already in the lock); `micromath` rejected (approximations change every golden). Guards: per-crate `clippy.toml`
bans platform-libm methods in `packages/sim` and `packages/dts-collision`, backed by a source-text test. The repo-wide
lint failed only on T-128's in-progress `packages/graphics-presets`. Not covered: `packages/terrain` foliage still
uses platform `sin`/`cos`, but the sim never calls it (renderer-side only).
