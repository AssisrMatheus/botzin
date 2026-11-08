# T-152: Sim yaw and pitch signs as the original's Move

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. `packages/sim` takes `Move` yaw and pitch in the original's signs: positive yaw turns right, positive pitch looks down (`docs/research/camera.md`, "Mouse yaw and pitch", cited to `default.bind.cs` and the binary). This covers `player_physics.rs` `look`, `flight.rs` `aim_vector`, the movement vector, the muzzle and `player_cast`, each with a named `cargo test` that cites the rule.
  2. The shell's negation in `CameraRig.route` (T-151) is removed, so the input on the wire carries the original's signs.
  3. Every sim value except the sign convention stays the same: the T-145 and T-151 parity tests pass. `GOLDEN_HASH_10000` and the other goldens change only with the stated reason (input sign convention) and are re-recorded.
  4. `test:e2e`, including T-151's `camera-follow` check unchanged, `test:classic` 10/10, and the completion line all pass.
- **Attempts:** 0/3
- **Depends on:** T-151

## Objective

Resolve Q-T151a: the sim reads mouse look in the original's signs, so replays and the wire carry the original's `Move` values.

## Done when

- [ ] Oracle items 1-4

## Notes / evidence

`docs/research/open-questions.md` Q-T151a.

## Questions

## Attempt log
