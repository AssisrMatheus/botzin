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

Now first in the queue (2026-11-07): `test:e2e`'s real-time loop check fails at HEAD (T-128: 2017 ms fed in 4056 ms,
49.7%; earlier runs 37-62%), so every task's e2e gate is red. T-128's lead: shader-compile stalls over 250 ms in the
first window after boot, which the check samples (`apps/game/e2e/match.ts`). Fix the cause in the app, for example
compile the match's pipelines and materials before the loop starts (r186 `renderer.compileAsync`), not by changing
the check. Never edit `apps/game/e2e/` (oracle). Host rule: one worker; heavy jobs under `flock work/.heavy.lock`.

## Questions

## Attempt log
