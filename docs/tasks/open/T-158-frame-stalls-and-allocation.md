# T-158: Remove the periodic frame stall and the per-frame allocation churn

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. The cause of each measured problem is found with a CDP trace and heap sampling (agent-browser: `Tracing`, `HeapProfiler.startSampling`, under the e2e lock), and recorded in this file with the call stacks:
     - (a) a 20-29 ms main-thread stall every 1 083-1 092 ms in a plain `/?match`, with or without `debug` or the fire script, outside the game's sim and render measures
     - (b) about 16 MB/s of JS heap growth during a plain match, which breaks the no-allocation-per-frame rule (AGENTS.md)
     - (c) a 191 ms freeze about 1 s after load
     - (d) the owner's stutter after firing or when the projectile appears
  2. Each cause is fixed. Long work leaves the frame or is spread over frames, per-frame allocations are pooled or hoisted, and first-use compiles (projectile, explosion, debris and splash materials or pipelines) join T-138's warm-up. Nothing is allocated per frame or tick, and every pool has an owner.
  3. A Bun or e2e check fails if a match's steady state allocates. For example, heap growth over 10 s of a local match under a set bound, measured in the dev browser.
  4. **Orchestrator's real-GPU re-measure in Claude in Chrome:** a plain match and a `script=fire&shots=3` match each run 10 s with no rAF interval above 12 ms after the first 3 s, and JS heap growth stays under 1 MB/s. `test:e2e`, `test:classic` 10/10 and the completion line all pass.
- **Attempts:** 0/3
- **Depends on:** T-138, T-150, T-155

## Objective

The owner reports (2026-11-07) that the game sometimes stutters, mostly after firing or when the projectile appears. The orchestrator's Chrome measurement on the real GPU (RTX 3070, 240 Hz, window in front, HEAD `5ec5c77`):

- **Normal frames:** p50 4.2 ms.
- **The periodic stall:** a 20.8-29.2 ms rAF gap every ~1 085 ms, in `/?match&debug&script=fire`, in `/?match&script=fire` and in plain `/?match`. During those gaps the `botzin:sim` measure stayed at most 0.3 ms and `botzin:render` at most 1.4 ms, so the time goes outside the frame callback.
- **No GC link:** the heap drops (~25 MB every ~1.5 s) do not line up with the stalls.
- **Heap growth:** about 160 MB per 10 s.
- **Early freeze:** one long task of 191 ms at ~1 s after load.
- **Baseline:** a 404 page on the same server shows no periodic stall.

## Done when

- [ ] Oracle items 1-4

## Notes / evidence

Note that 1 088 ms is 34 sim ticks of 32 ms (`HYPOTHESIS`: something periodic tied to the tick, such as the HUD, audio scheduling, net stats or a texture or buffer upload). The worker's browser renders on SwiftShader, so it can find causes but not real-GPU timings. Item 4 is the orchestrator's.

## Questions

## Attempt log
