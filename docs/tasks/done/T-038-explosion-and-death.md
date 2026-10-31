# T-038: Explosion coverage, damage falloff and the dead threshold

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** `research/physics.md` gives explosion radius, damage falloff, coverage test, knockback (if any), terrain damage (if any) and the dead threshold for the MVP weapon, each cited (`bin:`/`script:`); and a recorded hit from the original (offline in Wine) reproduces the damage to the nearest hit point with a Rust reference function
- **Attempts:** 1/3
- **Depends on:** T-035 (done), T-042 (trace capture)

## Objective

MVP goals 2 and 3: the engine-side half of damage and death that the scripts do not hold (T-035 "Not recovered").

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** decompiled the engine half with REA (Ghidra 12.1.2) and checked each piece against stock TGE: `applyDamage` `bin:0x4c2ec0`,
  `setDamageLevel` `bin:0x4c29e0`, `Player::updateDamageLevel` `bin:0x4a16e0`, `setDamageState` `bin:0x4c6310`, `Player::reset` `bin:0x4a2ec0`,
  `calcExplosionCoverage` `bin:0x4ed6c0`, `containerSearchCurrRadiusDist` `bin:0x5fed60`, `initRadiusSearch` `bin:0x600cb0`, `Player::applyImpulse`
  `bin:0x4a1f30`, `setVelocity` `bin:0x4a1ef0`, `containerBoxEmpty` `bin:0x5fdb10`. Fitted the unknown bot box and falloff to the 8 recorded `applyDamage`
  amounts of golden-2 and golden-1a. Wrote `packages/damage-ref` (pure functions) and `tests/golden.rs`.
- **Oracle:** `cargo test -p botzin-damage-ref --test golden -- --ignored --nocapture` -> PASS, 4 tests; `8 hits, worst error 0e0` (bit-exact `f32`); the `radiusDamage`
  falloff, `%g` rounding, kill (99 -> 100), clamp (66.3425 -> 100), respawn reset and the dead-target rule all reproduced. `pnpm --filter @botzin/cite-check start`
  PASS (485 citations), `rust-gate negative packages/damage-ref` every fault caught.
- **Output:** per hit (dist, `%distScale`, predicted, recorded): `2.4127 0.929368 32.5279 32.5279` ... `3.7554 0.862229 30.178 30.178`; table in `research/physics.md` "Explosion and damage".
- **Learned:** falloff is linear from the target's near side (`dist` = box-centre distance minus the shortest box side), coverage is a terrain/static ray test, amounts pass through `"%g"`
  (6 digits); dead = `level >= maxDamage` set by `Player::updateDamageLevel` only while Enabled; `reset()` clears only damage level and state; the push is `velocity += impulse / 80`,
  direction verified (cos >= 0.998), size not; `containerBoxEmpty` is a box-polygon test, not a point test. No terrain damage found.
- **Not done:** blocked coverage, a direct hit plus splash on a player, a yawed bot's box, the push size and the motion after it, ST/HT other than 100 (all `HYPOTHESIS` or unverified in the note).
- **Next:** none for the oracle; `T-045` must correct its `reset()` and `containerBoxEmpty` assumptions (mail). A new task is needed for `Player` movement after an impulse.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `botzin-damage-ref` tests incl. ignored pass (8 recorded `applyDamage` amounts bit-exact,
  kill, clamp, respawn reset, dead target); `cite-check` PASS (485); `rust-gate negative packages/damage-ref` 9/9.
  Falloff: `scale = dist < 1 ? 1 : 1 − (dist − 1)/20` over the near-side distance, amount `35 × scale` with `%g`
  rounding; dead at `level >= maxDamage` (`bin:0x4a16e0`); push direction verified, size `HYPOTHESIS`; no terrain
  damage found. Follow-ups routed: push dynamics → T-049; blocked coverage / direct hit → T-072; `reset()` and
  `containerBoxEmpty` corrections → T-047.
