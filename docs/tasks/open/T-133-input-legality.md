# T-133: Input legality in the sim (Move clamp, quantise, equip check)

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** ADR 0020, Decision 7, row A, every item, verbatim (`docs/adr/0020-match-integrity.md`).
- **Attempts:** 0/3
- **Depends on:** T-127

## Objective

Port the original's `Move` clamp, quantise and unclamp (`bin:0x48c870`, `bin:0x48c7e0`, `bin:0x48c790`) and the equip-slot check, so out-of-range inputs act exactly as the original's legal range (INV-NET-008). A parity gap and a cheat: today a forward axis of 5.0 moves a bot 3.29 times as far.

## Done when

- [ ] ADR 0020 Decision 7 row A passes

## Notes / evidence

## Questions

## Attempt log
