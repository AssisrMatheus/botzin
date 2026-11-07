# T-138: Dev match frame time in the e2e browser

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) a three.js Inspector or `test:perf` dump of the dev match in the e2e browser names where
  each frame's time goes (CPU per subsystem, GPU per pass) and whether the browser renders on a GPU or a software
  adapter; (2) the cause of about 340 ms per frame (T-115 re-architect, `work/t-115/arch/`) is fixed or attributed to
  the host (software adapter), with numbers; (3) `test:e2e`'s real-time loop check passes with at least 75% of elapsed
  time fed, three runs under the lock; (4) `test:classic` stays 10/10; (5) the completion line exits 0.
- **Attempts:** 0/3
- **Depends on:** T-115

## Objective

Find why the dev match draws at about 3 fps in the e2e browser even at HEAD, and fix it if it is ours.

## Done when

- [ ] Oracle items 1-5

## Notes / evidence

## Questions

## Attempt log

### 2026-11-07 orchestrator: on hold

On hold during the MVP push (owner, 2026-11-07).
