# T-290: Bun tests that spawn cargo run do not time out while turbo compiles

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when every Bun test that spawns `cargo run` (terrain, snapshot and others found by search) passes under a cold
  build inside `pnpm test` (turbo compiling in parallel), by a prebuilt binary or a per-test timeout sized to the
  build, 3 runs in a row on a cold target, with no loosening of what the tests assert.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

Bun tests that spawn cargo run do not time out while turbo compiles, ported from the original's code and data.

## Done when

- [ ] Cause cited from the original's code or data
- [ ] Port and test
- [ ] Oracle passes

## Notes / evidence

- Filed by the T-223 orchestrator, 2026-11-12. Source: Validator proposal (2026-11-12 day handoff, Next 6): those tests time out at 5 s while turbo compiles.

## Questions

## Attempt log
