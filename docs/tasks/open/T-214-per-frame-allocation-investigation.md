# T-214: Find and remove per-frame and per-tick allocation (post-MVP)

- **Goal:** G1
- **Agent:** re-analyst
- **When:** post-MVP (owner, 2026-11-11): start after the MVP features land, not before.
- **Oracle:** PASS when all of these hold:
  1. A heap-sampling profile (agent-browser over CDP, `HeapProfiler.startSampling` with `samplingInterval` 512 B,
     under `flock work/.heavy.lock flock work/.e2e.lock`) of a dev local match, 10 s after the 6 s settle that
     `apps/game/e2e/allocation.ts` uses, taken twice: once on the real clock (ticks and frames) and once on the manual
     clock (frames only). Every allocation site whose stack contains a frame from the port's own code (`apps/*/src`,
     `packages/*/src`, the sim and snapshot glue) is listed in this file with its stack, and is either removed or
     recorded under "Accepted sites" with a reason (for example, allocated once per turn rather than per tick, or
     only on a change). An allocation that three.js r186, React or the browser make on their own is attributed with a
     line cited from the installed source (`apps/game/node_modules/three/src/...`) and does not count against the
     port.
  2. A new automated check, run by `test:e2e`, fails when a sampled allocation in a steady-state match has a stack
     with a port-code frame that is not in this file's "Accepted sites". It replaces `RATE_BOUND_MB_PER_S` as the gate
     in `apps/game/e2e/allocation.ts`; that MB/s figure and the KB-per-frame figure become report-only (printed,
     never failing), citing the owner rule below.
  3. Both profiles and the check's output are under `work/t-214/`. The task-completion line, `test:e2e`, MVP 7/7 and
     `test:classic` pass.
- **Attempts:** 0/3
- **Depends on:** the MVP features (owner). Builds on T-158 (the earlier allocation and stall work, done).

## Objective

Steady-state play allocates nothing per frame or per tick in the port's own code. Total heap use may grow as the app
grows (more features, more content, more state); that growth is not a failure.

## Owner rule (2026-11-11)

"It's ok for allocation to grow as the app grows, it just cannot allocate per frame." A fixed MB/s ceiling on heap
growth is not the gate; allocation that repeats every frame or tick in the port's code is.

## Done when

- [ ] Oracle item 1: both profiles taken, every port-code site listed and removed or accepted with a reason
- [ ] Oracle item 2: the per-site check gates `test:e2e`; the rate and per-frame figures are report-only
- [ ] `docs/best-practices/threejs.md` ("Memory leaks and object pools") and `docs/architecture/tooling.md` say how
      the check works and how to add an accepted site
- [ ] Suites pass

## Notes / evidence

- Today's gate (T-158 oracle item 3, `apps/game/e2e/allocation.ts`): `usedJSHeapSize` rises summed every 100 ms.
  Real clock: at most 2.2 MB/s. Manual clock: at most 128 KB per drawn frame.
- Readings of the real-clock rate: 1.4 to 1.7 MB/s after T-158; about 1.8 on 2026-11-09 (`work/s-0109*/e2e.log`);
  2.14 to 2.16 on 2026-11-10 (`work/orch-w*/e2e.log`); 2.18 to 2.22 on 2026-11-11 after T-213, one FAIL
  (`work/t-213/orch-e2e.log`).
- Readings per drawn frame: 89 to 103 KB, which T-158 put down "mostly to three.js's own per-object work"
  (`allocation.ts` header). Under the owner rule that figure must be split into the port's share and three.js's
  share: whatever the port allocates there is in scope.
- The test browser renders on SwiftShader at about 10 fps, so the real-clock run is dominated by per-tick work. Take
  real-GPU readings in Claude in Chrome (`reference-chrome-gpu-timing`; ask the owner to bring the window to the front).
- Places to start (`HYPOTHESIS`, not measured): the per-tick `toMatchHud` object (`apps/game/src/match/match-hud.ts`),
  React re-renders of the Classic HUD when `classicSame` is false, the frame reader's event lists
  (`apps/game/src/match/frame-reader.ts`), nameplates, effects layers, and the WASM-to-JS copies of each tick's frame.

## Questions

## Attempt log

### 2026-11-14 orchestrator: measured where it shows

On the real GPU the e2e allocation check fails at about 17 MB/s (T-274's escalation); that measurement is T-314.
