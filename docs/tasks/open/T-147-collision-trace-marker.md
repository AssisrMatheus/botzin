# T-147: Fix the T-081 collision trace data (no start marker)

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the cause of `collision_replay`'s "no start marker" (`packages/sim/tests/collision_golden.rs:259`, reading `work/traces/t-081-run`) is found and recorded; (2) the trace is regenerated or the reader fixed per the trace's documented format (`trace-moves verify --scenario work/t-081/scenario.txt`), without changing what the test asserts; (3) `cargo test -p botzin-sim --test collision_golden -- --include-ignored` passes; (4) the completion line passes.
- **Attempts:** 0/3
- **Depends on:** T-144

## Objective

A data-dependent golden fails before running the sim; found while re-checking T-144.

## Done when

- [ ] Every oracle item passes

## Notes / evidence

## Questions

## Attempt log
