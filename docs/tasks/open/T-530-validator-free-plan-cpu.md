# T-530: Fit match validation into the Workers Free 10 ms CPU limit

- **Goal:** G4, G5
- **Agent:** re-analyst
- **Oracle:** `cargo test -p botzin-validator` and `bun test` in `apps/match-validator`: a validation split into steps
  of at most the configured tick budget, with the DO's in-memory state discarded (simulated eviction) before every
  step, commits the same values as one-shot validation; a step's measured CPU on this host stays under the free-plan
  budget with the documented margin (`work/t-530/step-timing.md`); stepped and one-shot verdicts match on every fixture
- **Attempts:** 0/3
- **Depends on:** T-528

## Objective

The `MatchValidator` re-simulates a whole match on the Workers Free plan, whose CPU limit is 10 ms per invocation (Durable
Object alarms included), not the 30 s ADR 0062 assumed: short steps, back to back with no wall-clock pacing (owner,
2026-11-30), each resuming from state persisted in the DO's storage, so an evicted isolate never restarts from tick 0.

## Done when

- [ ] The validator can export and import its whole resumable state (sim `MatchState`, replay cursor, checkpoint and
      signature progress), byte-deterministic, through its C-ABI; or an equivalent resume from the last checkpoint
- [ ] `MatchValidator` persists it at the end of every step and resumes from it; `STEP_TICKS` sized from measured
      per-tick CPU (about 21 us/tick measured in T-528) with margin for instantiation, decode and storage
- [ ] WASM instantiation and `begin` measured; if `begin` cannot fit, it is split too
- [ ] ADR 0062 section 4 and `docs/specs/networking/match-validator.md` state the real limit and the step sizing
- [ ] Requests per match against the 100 000 requests/day free quota written down

## Notes / evidence

- Cloudflare limits page (read 2026-11-30): Workers Free "CPU time per HTTP request 10 ms"; the 30 s per request in
  the Durable Objects limits page is the paid default. T-528b's Attempt log raised it (`HYPOTHESIS` on alarm strictness).
- The sim already snapshots state for rollback (`packages/snapshot`, `packages/sim` net session); check it before
  writing a new serializer.

## Questions

## Attempt log
