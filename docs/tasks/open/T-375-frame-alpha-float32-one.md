# T-375: The frame's tick fraction rounds to 1.0 in float32

- **Goal:** G3
- **Agent:** re-analyst
- **Oracle:** PASS when (1) a unit test feeds the frame boundary an alpha in `[1 - 2^-24, 1)` and reads back a
  frame alpha `< 1`, failing with the fix removed; (2) `bun run e2e/run.ts --mode dev --only match` passes its "real
  time drives the fixed 32 ms loop" check 5 times in a row on one key on the real GPU; (3) no sim value changes (the
  determinism and parity suites the sim crate runs stay green).
- **Attempts:** 0/3
- **Depends on:** none

## Objective

The tick fraction a frame carries stays in `[0, 1)`, as the fixed loop produces it and the frame's contract states.

## Done when

- [ ] The alpha written into the frame is below 1 for every loop alpha below 1
- [ ] The e2e real-time check passes 5 in a row on one key
- [ ] The governing spec (ADR 0024's frame layout, or `docs/specs/game/shell.md` "Simulation loop") says where the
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
