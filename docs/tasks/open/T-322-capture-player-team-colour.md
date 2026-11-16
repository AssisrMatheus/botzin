# T-322: The local player's team (nameplate colour) follows the original's rule

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the rule that puts the original's local player (`@Player`) in a team, and so colours its
  nameplate, is cited from the original's scripts or binary, the port's scenario/sim follows it with a test, and the
  nameplate cell of deadcolony `bda-spawn` (cell 136 at 800x600, `work/t-299/b/deadcolony/`) passes the cell rule
  (original white, port red today) with world_3 `ship-bubbles` (red in both) still passing.
- **Attempts:** 0/3
- **Depends on:** T-299

## Objective

The port always puts the local client in the red team; the original's `@Player` is white on deadcolony and red on
world_3. Find the original's team-assignment rule and port it.

## Done when

- [ ] Team-assignment rule cited from the original's code or data
- [ ] Port and test (sim or scenario, not the capture script)
- [ ] `bda-spawn` cell 136 and `ship-bubbles` bot box pass

## Notes / evidence

- Filed by the T-223 orchestrator, 2026-11-16, from T-299 attempt 2 and its second validation
  (`docs/tasks/open/T-299-capture-bot-pose.md`): cell 136 (x500 y300, dG -12.7 dB -15.2) is the nameplate colour.
  `Scenario` has no team field (`packages/sim`, `docs/architecture/scenarios.md`).

## Questions

## Attempt log
