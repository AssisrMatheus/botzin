# T-119: Set up TypeGPU per ADR 0017

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** ADR 0017, Decision 3.7 (the five checks: CPU-simulated kernel test, `test:e2e --mode mvp` device and
  bit-exact checks, restart baseline with storage attributes, no second device, completion line).
- **State:** Parked. ADR 0017 does not adopt TypeGPU for the MVP; reopen only when a task names one of its three
  triggers.
- **Attempts:** 0/3
- **Depends on:** T-118

## Objective

Add the TypeGPU workspace and its first use exactly as ADR 0017 decides.

## Done when

- [ ] Oracle from ADR 0017 passes

## Notes / evidence

## Questions

- If TypeGPU comes back, is its `@typegpu/gl` peer dependency (WebGL tooling, used only for a backend check)
  acceptable under INV-PLATFORM-001? (T-118, 2026-11-07; asked when a trigger reopens this task.)

## Attempt log
