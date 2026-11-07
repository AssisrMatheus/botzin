# T-125: Tick path without heap allocation

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) a counting global allocator test in `packages/sim` runs 10 000 ticks of the golden match
  and reports zero allocations after warm-up; (2) `GOLDEN_HASH_10000` is unchanged; (3) `packages/rollback-gate` and
  every other consumer of `tick` build and pass their tests; (4) the completion line exits 0.
- **Attempts:** 0/3
- **Depends on:** T-121

## Objective

Remove the existing per-tick allocations T-121 found (`packages/sim/src/tick.rs` `earliest` candidates `Vec`,
`Ctx::emit`'s owned event `Vec`, spawn selection's `Vec`) with caller-owned, preallocated buffers, per the MEMORY rule.
Performance work after the MVP closes; it changes no behaviour.

Also from T-133 (2026-11-07): add the input-clamp event of ADR 0020 Decision 7 row A once events go to a
caller-owned buffer, and test that clamping an out-of-range input emits it without allocating.

## Done when

- [ ] Oracle items 1-4

## Notes / evidence

## Questions

## Attempt log
