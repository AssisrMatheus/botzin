# T-188: `waiting-camera` check samples the turn hand-over

- **Goal:** G4
- **Agent:** orchestrator (the check is the orchestrator's; a worker may propose the change)
- **Oracle:** PASS when `e2e/waiting-camera.ts` "the same client is in mode bot on its own turn" samples only frames
  inside the client's own turn (after the turn starts and before its shot or end of turn), with the cited rule for
  where the hand-over ends (`game.cs:523`, `837-864`, T-170, T-178), and the suite passes 6/6 in five runs in a row.
- **Attempts:** 0/3
- **Depends on:** T-178

## Objective

The check judges the acting client's camera mode only inside its own turn, so a sample taken during the hand-over no
longer fails it.

## Done when

- [ ] The window the check samples is cited from the turn rules
- [ ] Five runs in a row pass 6/6

## Notes / evidence

- Failed once on T-182's tree (modes `botOrbit`, `bot`; `work/s-0109e/waiting.log`) and once on T-184's
  (`bot`, `item`; `work/s-0109j/waiting.log`); both passed 6/6 on rerun. Neither task touched camera modes. The extra
  mode is the previous turn's orbit (`botOrbit`) or the end-of-turn item focus (`item`, `game.cs:837-848`), sampled at
  the edge of the client's turn.

## Questions

## Attempt log
