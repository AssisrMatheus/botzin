# T-047: Projectile and damage in the simulation

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** `packages/sim` advances projectiles with the `ballistics-ref` model and applies radius damage, the armour step, push and death on `MatchState`; T-037's and T-038's golden-trace oracles pass when replayed through the sim's `tick`
- **Attempts:** 1/3
- **Depends on:** T-045, T-037, T-038

## Objective

MVP goals 2 and 3 inside the sim.

## Notes / evidence

ADR 0011, `packages/game-schema`, `research/game-rules.md`, `research/physics.md`. Rules and values come only from the
original's code and data (AGENTS.md). Log through `botzin-log` (`architecture/logging.md`).

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Claude)

- **Tried:** `flight::BallisticFlight` (`ProjectileStep`): launch from the muzzle, per-tick flight with the MissionArea counter clamp,
  impact at `hit + 0.1 x normal`, `radiusDamage` (search, coverage, falloff, `Armor::Damage`, push), deletion 500 ms after the
  explosion. One implementation: `ballistics-ref` and `damage-ref` moved into `packages/sim` (`ballistics.rs`, `damage_model.rs`) and
  re-export them, because `ballistics-ref` depends on the sim for `WorldQuery`. `ProjectileState` gained `counter` and
  `explodedAtMs` (schemas regenerated, fixture updated; mapping and pinned totals unchanged, no citation changed). `reset()` now
  clears only the damage level and state; `containerBoxEmpty` is a cube-against-bot-box overlap (T-038 mail). The 10 000-tick
  sync golden hash changed (new fields, new reset) and a second 10 000-tick sync test runs `BallisticFlight` over a flat ground.
- **x87 finding (needed for bit-exact):** from `objdump` of `bin:0x4b5d40..0x4b6070`, `bin:0x5729d0`, `bin:0x5a62a0`: gravity is the
  double `-9.81` (`bin:0x7228a8`), temporaries stay extended and are stored once per expression, `PlaneF::intersect` and the hit-point
  interpolation likewise. Modelling that with `f64` made every sampled position error 0 (it was 2.4e-4) and every impact bit-exact
  except the 215-tick arc launched from the sim's own aim (7e-5).
- **Oracle:** PASS. `cargo test -p botzin-sim` 111 ok; `--include-ignored` (with `-p botzin-ballistics-ref -p botzin-damage-ref
-p botzin-game-schema -p botzin-dts-collision`) all pass. `cargo test -p botzin-sim --test flight_golden -- --ignored --nocapture`:
  8 shots through `tick_with`: power bit-exact, impact 0.000000 (shot 5: 0.00007; limit 0.001), counter equal, 8 `applyDamage` calls
  in order with bit-exact amounts and levels, kill/clamp/dead target as recorded. `ballistics-ref --include-ignored`: impact 0, position 0
  for all 8 shots. `pnpm --filter @botzin/sim build` ok; `rust-gate negative packages/sim` all caught; `pnpm --filter @botzin/game test:e2e`
  passes with one assertion updated (real damage instead of "the stub deals no damage", `apps/game/e2e/match.ts`).
- **Not done:** direct hit on a bot (T-072), bounce before arming, spread, `DoubleDamage`/drones/decoys, bot yaw in the explosion box,
  movement after the push (T-049: the velocity is set and never integrated), `Deactivate` and `Moving` image states (the cannon
  needs neither). The muzzle point is a fit (`HYPOTHESIS`, 0.016 RMS); the replay feeds the recorded launch position.
- **HYPOTHESIS left in code:** `DELETE_WAIT_MS` 500 (stock `DeleteWaitTime`), drag/gravity-reduction/gravity-scale constants (read 0.1/0/1 in
  all shots), `isBallistic = false` as a straight line, same-tick first step of a new shell, bot box without yaw.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `botzin-sim --test flight_golden -- --ignored` passes (8 golden shots through `tick_with`:
  power bit-exact, impacts within 0.00007, impact counters equal, all 8 `applyDamage` calls bit-exact incl. kill, clamp
  and dead target); `botzin-sim` 111 tests; `pnpm --filter @botzin/game test:e2e` → `PASS game e2e` (real explosion and
  damage); `rust-gate negative packages/sim` 9/9. Bit-exactness comes from modelling the x87 extended path with f64
  (`bin:0x7228a8`, `bin:0x5729d0`, `bin:0x5a62a0`). Still stubbed: direct hit, spread, bot yaw in the box, push
  integration (T-049), muzzle point fit (`HYPOTHESIS`), 500 ms delete (`HYPOTHESIS`). physics.md/glossary updates: T-074.
