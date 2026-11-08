# T-152: Sim yaw and pitch signs as the original's Move

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. `packages/sim` takes `Move` yaw and pitch in the original's signs: positive yaw turns right, positive pitch looks down (`docs/research/camera.md`, "Mouse yaw and pitch", cited to `default.bind.cs` and the binary). This covers `player_physics.rs` `look`, `flight.rs` `aim_vector`, the movement vector, the muzzle and `player_cast`, each with a named `cargo test` that cites the rule.
  2. The shell's negation in `CameraRig.route` (T-151) is removed, so the input on the wire carries the original's signs.
  3. Every sim value except the sign convention stays the same: the T-145 and T-151 parity tests pass. `GOLDEN_HASH_10000` and the other goldens change only with the stated reason (input sign convention) and are re-recorded.
  4. `test:e2e`, including T-151's `camera-follow` check unchanged, `test:classic` 10/10, and the completion line all pass.
- **Attempts:** 1/3
- **Depends on:** T-151

## Objective

Resolve Q-T151a: the sim reads mouse look in the original's signs, so replays and the wire carry the original's `Move` values.

## Done when

- [x] Oracle items 1-4

## Notes / evidence

- **Orchestrator review (2026-11-07).**
  - **Re-runs:** `cargo test -p botzin-sim` (233 pass) and `pnpm --filter @botzin/game test` (405 pass).
  - **Logs:** `work/t-152/e2e.log` (134 ok, 0 fail, `camera-follow` unchanged) and `classic.log` (10/10).
  - **The change:** the single sign change is in `player_physics.rs` `look`. The original adds the input to `mRot.z` (`bin:0x4ac670`), while the sim stores heading and elevation with the opposite sign, so the sim subtracts.
  - **Known failure, not caused by T-152:** the ignored `collision_replay` golden fails with "no start marker". It was already listed in the 2026-11-07 orchestrator handoff, and T-147 owns it.

`docs/research/open-questions.md` Q-T151a.

## Questions

## Attempt log

### Attempt 1: 2026-11-07, re-analyst (Sonnet)

- **Tried:** flipped the `Move` signs at the one boundary, `player_physics.rs` `look` (stored heading and elevation minus the wrapped yaw and pitch); stored state, snapshot and renderer keep their convention. Removed the negation in `CameraRig.route`. Added five named tests in `tests/movement/controls.rs` (look, `aim_vector`, movement vector, muzzle, `player_cast`). Updated `camera-rig.test.ts` and the scripted aim of `match-driver.test.ts` (pitch `-0.01` now looks up).
- **Oracle:** all PASS. cargo sim 233 + goldens, game-schema, validator, sim-derive (after rebuilding the stale `packages/sim/dist` wasm); game 405 pass; `test:e2e` exit 0 (134 ok, `work/t-152/e2e.log`); `test:classic` 10/10 (`classic.log`); completion line exit 0 (`completion.log`).
- **Goldens:** none re-recorded; `GOLDEN_HASH_10000` unchanged (scripted inputs and replays carry zero yaw and pitch). The ignored `collision_replay` fails with "no start marker" (missing trace data, unrelated).
- **Learned:** the recorded-Move goldens fed original angles with the wrong sign before; they still pass.
