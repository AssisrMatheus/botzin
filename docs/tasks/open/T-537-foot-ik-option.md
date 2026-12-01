# T-537: Foot IK as a player setting in Options

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** the Options tests pass (`pnpm --filter @botzin/ui test` for the changed component, the game's settings tests), and `bun apps/game/e2e/foot-ground.ts --both-feet --only swamp-steep-1` passes `foot-ground-both` with the setting on and prints the drop's gaps with it off, the setting read from the stored settings and not from a lever
- **Attempts:** 0/3
- **Depends on:** T-535, T-536

## Objective

Players turn foot IK on and off in Options (owner, 2026-12-01: "IK is a lever & settings on options to
enable/disable"); the lever stays for development.

## Done when

- [ ] Options shows a "Foot IK" on/off setting in both languages, stored with the other graphics settings, default on, applied without a reload
- [ ] Off means mode `drop` (the body still rests on the ground, no leg solve); on means `ik`. The `groundDrop` lever (`off`, `drop`, `ik`) still overrides it in development and debug builds and is absent from production (INV-LEVERS-002)
- [ ] The setting exists in a production build (it is a setting, not a lever) and follows the settings rules of the Options screen in both menus (Classic options and the modern shell) where graphics settings appear
- [ ] Component story and tests per `docs/best-practices/ui.md` (INV-UI-001); specs updated

## Notes / evidence

## Questions

- 2026-12-01 (orchestrator's reading, to confirm): "off" keeps the no-IK ground drop instead of going back to the
  original's floating feet; the lever's `off` remains for comparisons.

## Attempt log
