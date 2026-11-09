# T-173: Care packages drop between almost every turn

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. The original's item spawn rule at `endTurn` (`respawnItems`, `script:base/server/game.cs:1534-1577`, and every condition it reads: item count, cap, chance, round, pickups) is read in full and cited in `docs/research/` (the matching page).
  2. A headless Rust test runs the port's sim through at least 20 turns of a 2 x 2 match with no pickups and with pickups, and checks the spawn count and turns against the rule from item 1 (values exact, deterministic).
  3. If the port spawns more often than the rule (owner report, 2026-11-08: "a care package drop between almost every turn"), the sim is fixed from the cited rule; if the port already matches, the task records the evidence that the original drops as often.
  4. `test:e2e`, `test:classic` 10/10, `test:e2e:mvp` 7/7 and the completion line pass.
- **Attempts:** 0/3
- **Depends on:** T-170 (shares `packages/sim/src/field_items.rs`; start after T-170 is committed)

## Objective

The owner reports a care package drop between almost every turn; the port's item spawning must follow the original's rule.

## Done when

- [ ] Oracle item 1
- [ ] Oracle item 2
- [ ] Oracle item 3
- [ ] Oracle item 4

## Notes / evidence

- T-169's live notes: `endTurn` spawns while fewer than 4 items exist and focuses every camera on it (`docs/mail/T-169.md` item 1).

## Questions

## Attempt log
