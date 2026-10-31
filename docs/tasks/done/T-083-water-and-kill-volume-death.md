# T-083: Water and kill-volume death in the sim

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the `DeepWater` and `KillTrigger` (or whatever `world_1.mis` places) rules are ported into
  `packages/sim` from the scripts and engine, each cited (`script:`/`bin:`), with the water volume's shape settled
  (`research/sim-core.md` "water is a box" no longer open); (2) a sim test drives a bot into each volume and asserts the
  cited outcome (damage per tick or death, and the following respawn/turn rule); (3) the mapping entries
  `game-rules.json` for water and kill volume name the sim function that applies them, and `cargo test -p
botzin-game-schema` passes; (4) `cargo test -p botzin-sim -- --include-ignored` and `pnpm --filter @botzin/cite-check
start` pass. If a rule cannot be settled from code, a golden trace (one Proton launch, batched with other captures)
  settles it.
- **Attempts:** 1/3
- **Depends on:** T-049 (done). Writes `packages/sim`: not in parallel with T-005's sim changes, T-081 or T-082.

## Objective

Make falling into world_1's water or a kill volume do what the original does; today the mapping says `recovered` but
no sim code applies it.

## Done when

- [x] Rules ported and cited; tests pass
- [x] Mapping entries point at the code; `sim-core.md` water row settled

## Notes / evidence

MVP audit (2026-10-30): `game-rules.json:42`, `:142`; only `spawn.rs:95` mentions it; `player_move.rs:35` says water
is not met; `research/sim-core.md:53`.

## Questions

None blocking. Open, not needed for `world_1` (details in `research/sim-core.md`, "Water and kill volumes"): the exact fluid accept mask
(Botzin's `bin:0x60abc0` differs from stock 1.4; `waveMagnitude`, `viscosity`, `density`, `removeWetEdges` are not in
the content schema, which needs a `tooling/content-import` change), and the water physics (drag, buoyancy, swim), which
no bot inside the mission area can reach.

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** compared `Trigger`, `WaterBlock`, `waterFind`, `updateContainer` with `vendor/tge14` and
  `Torque-Marble-Blast-Gold`, then decompiled the binary (REA, Ghidra) for each: `Player::findContact` `bin:0x4aa7c0`
  (trigger branch calls `bin:0x4df8e0`), `Trigger::testObject` `bin:0x4ddae0`, `Player::buildPolyList` `bin:0x4a1fc0`,
  `ShapeBase::updateContainer` `bin:0x4c2d30`, water callback `bin:0x4c2b20`, `isPointSubmerged` `bin:0x628a00`, fluid lookup
  `bin:0x60abc0`. Ported `packages/sim/src/hazard.rs` (`kill_volume_box`, `box_in_volume`, `killing_volume`,
  `water_surface_z`, `water_rectangle`, `point_in_water_region`, `water_coverage`), wired the kill in
  `player_move::step_players` (+ `Params::kill_on_contact`, `player_physics::update_move`) and replaced
  `spawn::point_valid`'s box with the surface-and-rectangle test; 10 tests in `src/tests/hazards.rs`; notes in the
  three mapping entries; `research/sim-core.md` section "Water and kill volumes", water row settled.
- **Oracle:** `cargo test -p botzin-sim -- --include-ignored` -> PASS (129 lib tests plus the golden files, all ok);
  `cargo test -p botzin-game-schema` -> PASS (10 ok, totals pinned unchanged: no citation added);
  `pnpm --filter @botzin/cite-check start` -> `PASS cite-check: 523 script citations in 15 notes resolve, 0 failures`;
  `pnpm lint && pnpm format && pnpm typecheck && pnpm test` -> PASS (42 tasks).
- **Output:** `GOLDEN_HASH_10000` unchanged: no bot of that run enters the volume (the hash test passes).
- **Learned:** the killing volume is the trigger box z 23.0627 to 43.0627, entered when a face of the bot's box reaches it,
  tested in `findContact` every tick; the damage is `Armor::Damage(9999, DeepWater)` with no source. The water block is a
  surface at 43.2075 with no floor over a masked rectangle, harmless for `OceanWater`, and its physics cannot show on
  `world_1` (coverage under 0.1 above the volume, pinned by a test over every bot size). No Proton capture needed.
- **Next:** none for this task; the mask and the swim physics are open only for maps with lava or water outside the kill
  volume.

## Closed (2026-10-30, orchestrator)

PASS on re-run: `cargo test -p botzin-sim -- --include-ignored` and `cargo test -p botzin-game-schema` all suites 0
failed; `cite-check` PASS (523 script citations, 0 failures). Glossary terms requested in `docs/mail/T-083.md` are left
for the next docs pass.
