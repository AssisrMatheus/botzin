# T-278: The real-time loop check passes with a robust margin

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `[dev] match: real time drives the fixed 32 ms loop` passes 3 runs in a row with at least 25% margin
  over its threshold under the usual host load, by making the port's frames cheaper on the test browser (measured, cited
  per-frame costs) and, if the check's own arithmetic is wrong, by fixing it with the orchestrator's approval (the T-274
  validator found the window's starting fed time read but never subtracted); the pass condition is not loosened.
- **Attempts:** 0/3
- **Depends on:** T-274

## Objective

After T-274's fix the check reads 71 ticks from 2283-2300 ms fed against a 2018-2025 ms threshold, a one-frame margin on
SwiftShader (each frame capped at 250 ms, `MAX_FRAME_MS`, `match-engine.ts:242`); `1096b6a` fed 2783 ms, so about 480 ms is
still lost to the night's other commits (the sky box fetches among them).

## Done when

- [ ] Per-frame costs measured; the costliest addressed
- [ ] 3 runs at >= 25% margin

## Notes / evidence

- `work/t-274/`, `work/t-274-val/`; T-274 validation entry.

## Questions

## Attempt log
