# T-198: Player water drag and buoyancy in the sim

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when the sim applies the original's water effects to a bot standing or moving in water (drag,
  buoyancy, any speed or jump change; stock `Player` water code checked against the binary, the `PlayerData`
  water fields from each bot's datablock, cited), with Rust parity tests against the cited rule on `iceland` (the
  1.07 band between the water surface and the kill volume) and on `world_1`, determinism and replay tests unchanged,
  and `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 twice and the completion line pass (orchestrator runs the suites).
- **Attempts:** 1/3
- **Depends on:** T-191, T-184

## Objective

A bot in water moves as the original's does, before it reaches the kill volume.

## Done when

- [x] Rules and per-bot values cited (stock `Player::updateMove` water terms, binary check, datablock fields)
- [x] Ported in the sim with parity tests on both maps
- [x] Suites pass (orchestrator)

## Notes / evidence

- Found by T-191 (2026-11-09): on `iceland` the water surface is 1.07 above the kill volume (0.14 on `world_1`), so a
  bot can stand alive in water deep enough for drag and buoyancy to apply; the sim does not model them for players.
  A T-191 test pins the band (`packages/sim/tests/iceland.rs`). Per-bot values come from each bot's datablock, never
  a code constant.

- **T-190 world_1 map golden changed (T-198, 2026-11-09).** `packages/game-schema/fixtures/map.world_1.t190-golden.json`,
  `water[0]` (`River`): two fields **added**, `density: 1` and `viscosity: 8`
  (`script:base/data/missions/world_1.mis:873 density = "1"`, `:874 viscosity = "8"`). They are new `WaterBlock` schema
  fields (`WaterBlock+0x510`, `+0x514`: the `addField` pushes at `bin:0x628217`, `bin:0x62822e`), read by
  `ShapeBase::updateContainer` (`bin:0x4c2d30`). No existing value of `world_1` changed (name, liquid type, position,
  scale and every other map field are byte for byte the old ones); the golden's test parses with
  `deny_unknown_fields`, so it must carry the new required fields.

## Questions

## Attempt log

### Attempt 1 (2026-11-09, re-analyst)

- **Stock first.** Stock 1.4 `ShapeBase::updateContainer` (`shapeBase.cc:1280`, `waterFind` `:1227`) and `Player::updateMove`
  (`player.cc:1452-1466` underwater speeds, `:1639-1644` buoyancy and drag). Binary (REA/Ghidra on `work/t-183/botzin.patch.exe`,
  SHA-256 `18a1eb2e...e46b`, plus `work/t-049/full.dis`): `updateContainer` `bin:0x4c2d30`, `waterFind` `bin:0x4c2b20`, the speed
  branch `bin:0x4acadc..0x4acc0c` (0.9 double `bin:0x7278d8`), buoyancy `bin:0x4ad522..0x4ad57c` with `isZero` `bin:0x42a9f0`, drag
  `bin:0x4ad589`; all equal stock (one inert difference: Botzin zeroes the liquid type static before the point test). Field
  offsets from the `addField` pushes (`ShapeBaseData` drag `+0x6c`, density `+0x70`; `PlayerData` `+0x33c/+0x340/+0x344`;
  `WaterBlock` density `+0x510`, viscosity `+0x514`). Constants read from the exe: 0.1 (`0x71c838`), 0.9, 0.0001, 0.5. Details:
  `docs/research/player-water.md`, "In the sim".
- **Data.** `ArmorDef` + `density`, `max_underwater_{forward,backward,side}_speed` (`player.cs:600`, `:612-614`); `WaterBlock` +
  `density`, `viscosity` (`world_1.mis:873-874`, `iceland.mis:481-482`); `content-import` reads them with their lines; fixture and
  `content.schema.json` regenerated (no schema version bump, as T-174). The T-190 world_1 map golden got the two new water fields
  (Notes above).
- **Port.** `hazard::update_container` (`Container`: coverage, drag, buoyancy); `water_coverage` now divides in `f64` and stores
  once (`bin:0x4c2bd0`); `player_move.rs` computes the container per bot at the tick's start and derives the `onEnterLiquid`
  liquid from it; `player_physics.rs`: underwater speeds from 0.9, buoyancy with the standing-still exception, drag from the
  container.
- **Tests.** `src/tests/movement/water.rs` 6 tests (container at 21 depths, standing still at 4 depths bit for bit, underwater and
  waist-deep walking speeds, a sink tick by tick against the `f64` rule, datablock-driven values, `world_1` as shipped: living bot
  dry, a body sinks by the rule). `tests/iceland.rs` + 2 `#[ignore]`d tests (container at the deepest shore-band ground against
  `I:481-482` and every bot datablock; a drop into the band tick by tick, landing alive, standing still).
- **Checks.** `cargo test -p botzin-sim --no-fail-fast -- --include-ignored`: all ok (lib 287, iceland 11/11, every golden, rollback
  and replay suites unchanged, `work/t-198/sim-test-2.log`); `cargo test -p botzin-sim-derive` 11/11 (world_1 and iceland replays
  validate, `work/t-198/derive-test.log`); `cargo test -p botzin-game-schema -p botzin-content-import` ok; `cargo clippy --workspace
--all-targets -D warnings` and `-p botzin-sim -p botzin-game-schema --target wasm32-unknown-unknown` clean; `cargo fmt --check` clean;
  `pnpm --filter @botzin/sim build` sha256 `513b70ba...2596`; `cd apps/game && bun test src/match` 146 pass. No `world_1` golden
  changed, so none was re-blessed. No Rust dependency change (`rust-gate inputs` not needed). No Proton launch.
- **Oracle:** the Rust parts PASS; suites and the completion line are the orchestrator's. READY FOR SUITES.
- **Fix after the suites (2026-11-09):** `pnpm typecheck` failed in rustdoc (`player_move` public docs linked the private
  `crate::player_physics`, `work/s-0109n/completion.log:950`). The doc now names the module in plain text, with no link.
  `pnpm --filter @botzin/sim typecheck` exit 0 (`work/t-198/typecheck.log`); `cargo doc -D warnings` for game-schema and
  content-import clean. Only a comment changed, so the sim WASM was not rebuilt.

- **Orchestrator review (2026-11-09): PASS.** Suites (`work/s-0109n/`): Classic 10/10, e2e exit 0 (54 frames, 99.3 KB), MVP 7/7 twice, presets PASS, `waiting-camera` 6/6, lint and format exit 0; typecheck first failed on a T-198 rustdoc link to a private item, fixed, then typecheck and test exit 0 (`completion2-*.log`). Done.
