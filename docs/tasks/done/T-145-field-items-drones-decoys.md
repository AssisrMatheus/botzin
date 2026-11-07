# T-145: Field items, repair drones and decoys as the original plays them

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `docs/research/match-rules.md` (T-144's page) gains cited sections for field items
  (`respawnItems`, `getItemSpawnPoint`, `game.cs:1509-1579`, called at `game.cs:339`; effects and timers in `item.cs`),
  repair drones (`activateRepairDrones`, `game.cs:241-267`) and the decoy producer (`weapons/decoyproducer.cs`,
  `game.cs:554-584`), including what the original does when no lobby choice was made (the MVP has no lobby); (2)
  `packages/sim` ports each one that applies to a world_1 match with those defaults, deterministic and allocation-free
  per tick, with a named `cargo test` per cited rule and the damage modifiers in `damage_model.rs` wired to what grants
  them; (3) the renderer shows the items, drones and decoys that exist in the snapshot using converted original
  shapes (dev-only assets, INV-ORIGINALS-002); (4) `GOLDEN_HASH_10000` changes only with a stated reason and
  re-recorded goldens; (5) the completion line passes.
- **Attempts:** 1/3
- **Depends on:** T-144

## Objective

The rest of the original's match state from the T-144 inventory (rows 27, 59-62): field items, repair drones and
decoys.

## Done when

- [x] Oracle items 1-5 (attempt 1, PASS; logs in the attempt entry)

## Notes / evidence

`work/t-144/rules-inventory.md`. Cataclysm water rise (row 63) is likely dead for shipped data (HYPOTHESIS); confirm
and skip if so. Validate from the code: headless tests, no played match.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-07): PASS

- Scope decision, from the code (`docs/research/match-rules.md`, "Field items, drones and decoys (T-145)"): field items run in every
  match (`endTurn` calls `respawnItems`, no lobby switch); repair and shield drones and the decoy producer exist only for a client
  that enabled them in the lobby (`isItemEquipped`, `addPlayer`), and the MVP client holds `SingleCannon` only, so they are
  documented as dead for the MVP defaults and not ported. The repair drone also heals nothing in the original
  (`$Game::RepairDroneAmount` is never defined). `$Item::RespawnTime` and `PopTime` are dead (the spawned item is not static, and
  nothing throws items). Cataclysm unchanged (dead).
- Ported (`packages/sim/src/field_items.rs`, wired in `tick.rs`, `turn.rs`, `flight.rs`, `damage.rs`, `spawn.rs`): `respawnItems`,
  `getItemSpawnPoint`, the kind roll, `Item` fall and rest (stock `item.cc`, `HYPOTHESIS` for the shipped engine), pickup by world-box
  overlap, `HealthPack` (repair reserve and `ShapeBase::processTick`), `DoubleDamage` (count to 10, doubling in `Armor::Damage`, cleared
  when the followed shell is removed), `BoobyTrap` (radius damage, 500 ms delete). New content (`fieldItems`, `armor.repairRate`) is read
  by `tooling/content-import` (`field_items.rs`) from `game.cs`, `item.cs`, `player.cs` and the DTS bounds; new state `items`,
  `rng.items`, `repairReserve`; snapshot entity kind `item` (layout code 2, no version change); renderer draws `itempack_g2` with its
  `ambient` loop (`match-model.ts::loadItemModel`, disposed in `match-engine.ts::dispose`); `asset-pack` roots add the three items.
- Tests: 20 in `packages/sim/src/tests/field_items.rs` (one per cited rule). `cargo test` of sim, snapshot, game-schema and
  content-import: all pass. `pnpm --filter @botzin/game test`: 301 pass.
- `GOLDEN_HASH_10000`: `0x9458_8ea4_9e97_6bc6` to `0x9fda_a816_110a_a2fe`. Reason: new hashed fields (alone: `0xd2c8_f244_0573_b2b6`)
  and items spawning each turn. Two allocation tests reserve `state.items` after cloning, as they already do for `projectiles`.
- Not ported, `HYPOTHESIS`: the item's box sweep against walls, buoyancy, players as rays, process-list order of items against
  players; the fade is in `opacity` but not drawn.
- Logs: `work/t-145/e2e.log`, `work/t-145/classic.log`.
