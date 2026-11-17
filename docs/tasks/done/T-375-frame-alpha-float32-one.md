# T-375: The frame's tick fraction rounds to 1.0 in float32

- **Goal:** G3
- **Agent:** re-analyst
- **Oracle:** PASS when (1) a unit test feeds the frame boundary an alpha in `[1 - 2^-24, 1)` and reads back a
  frame alpha `< 1`, failing with the fix removed; (2) `bun run e2e/run.ts --mode dev --only match` passes its "real
  time drives the fixed 32 ms loop" check 5 times in a row on one key on the real GPU; (3) no sim value changes (the
  determinism and parity suites the sim crate runs stay green).
- **Attempts:** 1/3
- **Depends on:** none

## Objective

The tick fraction a frame carries stays in `[0, 1)`, as the fixed loop produces it and the frame's contract states.

## Done when

- [x] The alpha written into the frame is below 1 for every loop alpha below 1
- [x] The e2e real-time check passes 5 in a row on one key
- [x] The governing spec (ADR 0024's frame layout, or `docs/specs/game/shell.md` "Simulation loop") says where the
      fraction is clamped, and the code cites it

## Notes / evidence

- Found 2026-11-17 by the T-360 orchestrator while the T-374 checks ran. The e2e check "real time drives the fixed 32
  ms loop" (`apps/game/e2e/match.ts:385-393`) failed intermittently on several trees (2026-11-17: under load and alone;
  older failures in `work/runs/*/` logs with fed time inside its tolerance). Its detail now prints the alpha range;
  a passing run read `[1.0658141036401504e-14, 0.993749976158142]`: float32 values.
- Cause (HYPOTHESIS until the test pins it): `match/fixed-loop.ts` writes `left / tickMs` with `left` in
  `[0, 32)` (division by 32 is exact), so the loop's alpha is below 1; the sim stores it as `f32`
  (`packages/sim/src/render.rs:29`, `ffi.rs:681,695,724,996`), and any alpha above `1 - 2^-25` rounds to `1.0`,
  which fails the check's `alpha < 1`.
- Confirmed in a failing run (`work/runs/e0ca1e9-ebe82bb6250eff9a/t374-e6-e2e.log`): 128 ticks from 4108 ms fed in
  4039 ms elapsed (inside the check's tolerance), alpha range `[0.0031250000465661287, 1]`: the maximum is exactly 1.
- Fix candidates: clamp to the largest `f32` below 1 (`0.99999994`) where the alpha crosses into the sim (the TypeScript
  wrapper or the Rust entry), or keep it as `f64`. Drawing at alpha 1 equals drawing the current tick, so the visible
  effect is nil; the point is the contract and a reliable check.
- Not a simulation rule: the alpha is presentation only (INV-PLATFORM-007 interpolation); it never enters sim state.

## Questions

## Attempt log

### Attempt 1: 2026-11-17, re-analyst (Sonnet)

- Boundary: Rust, `packages/sim/src/ffi.rs` `clamp_alpha` (called from `Run::view`, the one place every entry
  `snapshot`/`frame`/`write_*` passes through). The old code was `alpha.clamp(0.0, 1.0)`, which keeps 1.0. The rounding to
  1.0 happens in the JS-to-wasm `f32` conversion before Rust runs, so a Rust clamp cannot tell a rounded 1.0 from an
  intended one; the contract is `[0, 1)`, so every `alpha > 0x3F7FFFFF` becomes `0x3F7FFFFF` (0.99999994). NaN and
  negatives give 0. No TS change.
- Test: `tests::frame::the_frame_alpha_stays_below_one` (`packages/sim/src/tests/frame.rs`). With the clamp line swapped
  back to `alpha.clamp(0.0, 1.0)` it fails (`sent 1: 1`); restored, it passes.
- Checks: `cargo test -p botzin-sim` (all lib, determinism and parity tests) via `target/debug/run-record run --suite
t375-sim`: exit 0, `work/runs/385a51c-d341b2b970126953/t375-sim.{log,result}`; clippy `-D warnings` clean.
- WASM rebuilt (`rust-gate build-wasm` in `packages/sim` under `flock -x work/.tree.lock`), sha256
  `55c29900d91d1c53f43351eb91bd679102ecd591bee29f430c535f10b1d613c7`.
- Spec: `docs/specs/game/shell.md` Snapshot row. Not run (orchestrator): the e2e real-time check, 5 in a row.
- **Oracle 2 (orchestrator, 2026-11-17):** `bun run e2e/run.ts --mode dev --only match` 5 runs in a row on one key
  (`work/runs/385a51c-757caf57ef3b2b55/t375-match-{1..5}.result`), the real-time check ok each time; two runs read a
  largest alpha of `0.999999940…` (the clamp's value, `0x3F7FFFFF`), where the unclamped frame rounded to 1.0.

### Validation 1: 2026-11-17, re-architect (black box): PASS

- **Citations.** `ffi.rs` `clamp_alpha` (called by `Run::view`, the only way into `write_frame` and `write_snapshot`)
  and the test cite `docs/specs/game/shell.md#simulation-loop`, INV-PLATFORM-007 and T-375; the spec's Snapshot row
  names the clamp. The alpha reaches only `RenderSnapshot.alpha` and frame offset 16; no sim state reads it. doc-links
  PASS. Not blocking: no spec's `## Covers` lists `packages/sim/src/ffi.rs` (a sim-crate spec is a follow-up).
- **Oracle.** Two mutations in `ffi.rs` fail `the_frame_alpha_stays_below_one`; restored byte-identically
  (`work/t375-validate/run.log`). `t375-match-1..5` on one key (`385a51c-757caf57ef3b2b55`), all PASS on the real GPU,
  runs 2 and 3 at the clamp's value; a confirming run on the current key passes
  (`work/runs/385a51c-7ce40b190b5fcb5a/t375-validate-match.result`). `cargo test -p botzin-sim` 360 ok
  (`work/runs/385a51c-7ce40b190b5fcb5a/t375-validate-sim.result`); ignored determinism tests 19 passed. The WASM
  rebuilt from the source is byte-identical to `dist` (sha256 `55c29900…1d613c7`).
- **Diff.** NaN and negatives give 0; values up to the clamp are unchanged; the frame layout is unchanged.
- **Verdict.** PASS.
