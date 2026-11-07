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
- **Attempts:** 0/3
- **Depends on:** T-144

## Objective

The rest of the original's match state from the T-144 inventory (rows 27, 59-62): field items, repair drones and
decoys.

## Done when

- [ ] Oracle items 1-5

## Notes / evidence

`work/t-144/rules-inventory.md`. Cataclysm water rise (row 63) is likely dead for shipped data (HYPOTHESIS); confirm
and skip if so. Validate from the code: headless tests, no played match.

## Questions

## Attempt log
