# T-134: Replay recorder

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** ADR 0020, Decision 7, row B, adapted to the owner's code-before-play rule (2026-11-07): an in-process
  headless two-peer rollback test (no browser; like T-127's spike in `work/t-127/`) plays the golden match, each peer's
  session exports its replay (MessagePack, INV-NET-001/004), and the input and hash sections are byte-equal between
  the two peers; the size per minute is reported; the export makes no per-tick allocation (the T-125 allocator test
  style); the completion line exits 0. The browser MVP run is a milestone check, not this task's oracle.
- **Attempts:** 0/3
- **Depends on:** T-133

## Objective

Record start record, input change runs and chunk hashes per session and export MessagePack (INV-NET-001/004). After the MVP.

## Done when

- [ ] ADR 0020 Decision 7 row B passes

## Notes / evidence

## Questions

## Attempt log
