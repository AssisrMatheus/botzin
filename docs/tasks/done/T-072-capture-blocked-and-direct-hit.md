# T-072: Golden trace 3: blocked splash coverage, a direct hit, push dynamics

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** one launch (owner rule: launches rare; batch with any other pending capture need, e.g. the live MissionArea clamp) made with `tooling/trace-capture` writes `work/traces/t-072-golden-3/` that `verify --scenario` passes with only allow-listed caveats, and the scenario requires: a splash with partial coverage (a static between impact and bot), a direct hit plus splash on one player, the pushed bot's position and velocity for 30 ticks after the impulse, and one shot that leaves the MissionArea; `packages/damage-ref` reproduces the new damage amounts bit for bit
- **Attempts:** 1/3
- **Depends on:** T-038 (done), T-064 (statics, for the blocking geometry)

## Objective

T-038 left these `HYPOTHESIS`: blocked coverage, direct hit plus splash, push size and the motion after it.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Claude)

- **Tried:** Static first, then two launches (launch 1 flawed, reason in `docs/mail/T-072.md`; launch 2 the golden trace).
  Tooling (`tooling/trace-capture/src/`): breakpoints at `calcExplosionCoverage` (`bin:0x4ed7cf/0x4ed800/0x4ed843/0x4ed886/0x4ed898`,
  decompiled with `objdump -d` on the unpacked dump: it returns 1.0 or 0.0 in `ST0`, a first ray, a ray up by 1.0 and a third ray), at
  `Player::applyImpulse` (`bin:0x4a1f30`: `velocity += impulse / [ecx+0x684]`, velocity at `+0x850`), `coverage`, `push`, `motion`
  and `shooter_velocity` records, a shot held open for 30 samples per pushed bot, four new scenario keys, record checks in `verify`
  (`explosion.rs`), unit tests. Planning: `work/t-072/planner` (copy of `terrain_world.rs` and `statics_world.rs`, the engine tick
  integrator, a coverage search with perturbation margins over `world_1.ter` and the 34 statics), positions in
  `work/traces/t-072-golden-3/README.md`; wind pinned by a listed script so the plan holds. Driver: `work/t-072/input.sh`, `input3.sh`.
- **Oracle:** PASS. `trace-capture verify work/traces/t-072-golden-3 --scenario work/traces/t-072-golden-3/scenario.txt`:

  ```text
  PASS 1 provenance
  PASS 2 shots
  PASS 3 trajectory
  PASS 4 damage
  PASS 5 scenario
  caveat run.txt: executable 18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b is not a retail file; exe_origin says it derives from f5390dd9dc9b503edc064319f2e292daef37ced5a644ea1b31f3ab427bed8de7: T-001 unpacked botzin.gll dump
  caveat shot 1: bots read at after-fire, not at the turn start
  PASS
  ```

  Both caveats are on the T-054 allow-list (exe not retail; shot 1 bots after the fire path). `review_fixtures -- --include-ignored`:
  52 passed; `pnpm --filter @botzin/rust-gate start negative tooling/trace-capture`: PASS 9/9; `cargo test -p botzin-damage-ref --
--include-ignored`: 4 + 3 passed (`golden3.rs`: direct 15.0, 5 splash amounts bit for bit, 6 coverage results and paths, 5 impulses,
  5 pushes with 30 samples). Scenario file SHA-256 `09c6934d851a1c591ff3669f688aa3de279bad2e7e67fa714060790b11954077`.

- **Learned:** (1) coverage is 0 or 1 and `TSStatic` objects do not occlude (shot 5: `ribon_6` across the segment, engine `clear`); terrain
  blocks, with the one-unit retry (`over-clear` is the "partial" case); the search lists the projectile and the `outdoorflash`
  shapes. (2) A direct hit applies `directDamage` 15.0 then the splash 35.0 on the same bot. (3) `%dist` is not rounded in the
  damage amount (shot 4: 7.21846 against 7.2184 rounded), which `packages/sim` `damage_model::radius_damage` gets wrong, and the
  box centre in the impulse vector is a `%g` string; the push is `velocity += impulse / 80`, friction stops a bot in 11 ticks after
  moving under 3 units. (4) The MissionArea clamp live: counter 450 = 436 + 14. (5) Harness: a script call of
  `getImageLastPower` or `getMuzzleVector` starts a bogus recorder shot; `equipPlayer` gives 5 rounds; hold 3200 ms gives power 0.70
  to 0.74, 5200 ms gives 1.0; three presses produced no shot for an unknown reason after a refill. All in `docs/research/physics.md`
  "Golden traces" and "Explosion and damage". Static case A (shot 4) missed: the low-pitch shot grazed the terrain 15 units short.
- **Not done / limits:** shot 4's planned static case; the T-047 request (when the exploded shell is deleted, `DeleteWaitTime`: the shot window
  ends at the first player tick after the dispatch, so no deletion was recorded; a later capture could break at the projectile's `onRemove`); `docs/progress.md`, `docs/glossary.md` and the handoff note (outside this
  worker's write list; terms to add: `coverage`, `push` and `motion` records, `over-clear`); the sim fix for `%dist` and the impulse
  centre (mail to the orchestrator). The task stays in `open/` for the orchestrator to review and move.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `verify --scenario work/traces/t-072-golden-3` → PASS 1–5 and PASS (allow-listed caveats);
  `botzin-damage-ref --include-ignored` passes incl. `golden3.rs`; root lint green. Two launches (launch 1's own injected
  calls polluted the fire path; reason logged before launch 2). Findings: coverage is 0 or 1 (terrain ray, then a raised
  ray), `TSStatic` does not occlude; direct 15 then splash 35 on the same bot; push `velocity += impulse/80`, a bot moves
  < 3 units and stops within 11 ticks; MissionArea clamp seen live (450 = 436 + 14); `%dist` is not rounded while
  `getWorldBoxCenter` is `%g`-rounded → sim fix T-077. Exploded-shell deletion time not captured (stays `HYPOTHESIS`).
