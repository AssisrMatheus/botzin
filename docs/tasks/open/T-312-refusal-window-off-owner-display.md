# T-312: The WebGPU refusal check never opens on the owner's display

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when, during a full `e2e/run.ts` on the real GPU, the `preview:unsupported` check's browser runs on a
  virtual display (its Chrome process environment has no `WAYLAND_DISPLAY` and a `DISPLAY` that is not the owner's, read
  from `/proc/<pid>/environ` in a harness test or a recorded probe) while the real-GPU sessions keep the owner's display,
  three runs in a row with run records, and the check still passes (`alerts=1 backend=none`).
- **Attempts:** 0/3
- **Depends on:** T-282

## Objective

Owner, 2026-11-14: a headed window on the owner's display showed "This browser does not support WebGPU…". It was the
deliberate refusal check (`apps/game/e2e/run.ts:632`, INV-PLATFORM-001's oracle), which passed
(`work/runs/707daf5-64fc65b18b6f0bf4/t274-e2e-real-1.log:34`). `browser.ts` `browserEnvironment` drops `DISPLAY` and
`WAYLAND_DISPLAY` for the refusal mode so it runs on Xvfb, yet it reached the real display. `HYPOTHESIS`: agent-browser's
daemon, started by a real-GPU command with the owner's display, launches later sessions with its own environment, not
the per-command one.

## Done when

- [ ] Cause found (daemon environment or other), cited
- [ ] Refusal browser on a virtual display; real-GPU sessions unchanged
- [ ] Three runs in a row, check still passes

## Notes / evidence

- Same mechanism could put SwiftShader sessions on the owner's display too: check that mode as well.
- Write paths: `apps/game/e2e/browser.ts` and its tests, `work/t-312/`.

## Questions

## Attempt log
