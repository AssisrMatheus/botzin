# T-256: The interior hull query never returns a hull twice

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when the interior hull query (`packages/sim/src/interior_world.rs`, `getIntersectingHulls` port,
  `bin:0x5809e0`) cannot return a hull twice for any query box (a per-query search tag as the original uses, or a bound
  asserted against the largest hull count of the seven DIFs), with a test over a query box that covers every hull of the
  largest DIF; sim hashes of every playable map unchanged.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

The T-228 validator (2026-11-12) found the port's de-duplication list holds 256 entries and fills silently; past 256
distinct hulls one query could return a hull twice, which the original never does. Only player-sized queries use it today.

## Done when

- [ ] No duplicate for any query box; test
- [ ] Hashes unchanged

## Notes / evidence

- T-228 validation entry (`tasks/done/T-228-interior-collision-sim.md`).

## Questions

## Attempt log
