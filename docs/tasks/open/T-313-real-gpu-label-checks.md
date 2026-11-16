# T-313: Label checks pass on the real GPU

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `label follows the object at DPR 1/2`, `HUD Labels button` and `terrain frame still shows label`
  are `ok` in 3 real-GPU `e2e/run.ts` runs on one run-record key (adapter `nvidia/ampere`),
  with the cause cited (why label heights read 0 and the object sits 250 px from where the check expects it on the real
  GPU only) and the checks' expectations unchanged.
- **Attempts:** 0/3
- **Depends on:** T-282

## Objective

Found by T-274's escalation (2026-11-14, `work/runs/707daf5-{64fc65b18b6f0bf4,d8f19ac38a2ded3b,e28b896bbc5e899e}/t274-e2e-real-*`):
these label checks FAIL on the real GPU and pass on SwiftShader. Find which is wrong, the port or the harness timing.

## Done when

- [ ] Cause cited
- [ ] 3 real-GPU runs on one key

## Notes / evidence

- Write paths: the label code or the check's harness code the cause points to (granted per attempt), `work/t-313/`.

## Questions

## Attempt log

### 2026-11-16 orchestrator: still failing on the real GPU

Default e2e alone on a clean GPU (`work/runs/442e9f8-761a622d4ea2f490/e2e-real-clean.result`, `nvidia/ampere`): "label
follows the object at DPR 1/2", "HUD Labels button reaches the renderer" and "terrain frame still shows label" fail in
debug and dev (label heights 0).
