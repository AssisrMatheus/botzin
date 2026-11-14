# T-314: The allocation check passes at real-GPU frame rates

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the e2e allocation check passes in 3 real-GPU runs on one key (adapter `nvidia/ampere`) and on
  `--swiftshader`, its bound unchanged unless the owner agrees, with the source of the 16.8-17 MB/s measured on the real
  GPU (about 2,400 frames per window) named per allocation site (heap snapshot or allocation profile, recorded) and any
  per-frame allocation in port code removed (owner rule: nothing allocated per frame; heap may grow with the app).
- **Attempts:** 0/3
- **Depends on:** T-282, T-214

## Objective

Found by T-274's escalation (2026-11-14): on the real GPU the allocation check fails at about 17 MB/s; at SwiftShader's
low frame rate it passed. Per-frame allocation scales with frame rate, so this is the T-214 question measured where it
shows.

## Done when

- [ ] Allocation sites named (recorded profile)
- [ ] Per-frame allocation in port code removed; check passes on both adapters

## Notes / evidence

- Memory rule: `feedback-allocation-growth` (only per-frame/per-tick allocation in port code fails).
- Write paths: the files the profile names (granted per attempt), `work/t-314/`.

## Questions

## Attempt log
