# T-314: The allocation check passes at real-GPU frame rates

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the e2e allocation check passes in 3 real-GPU runs on one key (adapter `nvidia/ampere`), its bound unchanged unless the owner agrees, with the source of the 16.8-17 MB/s measured on the real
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

### 2026-11-16 orchestrator: still failing on the real GPU

Default e2e alone on a clean GPU (`work/runs/442e9f8-761a622d4ea2f490/e2e-real-clean.result`, `nvidia/ampere`):
6.27 MB/s against the 2.2 MB/s bound (601 frames).

### 2026-11-16 orchestrator: split into per-module children

T-214's site list (`work/t-214/*.sites.json`, per file in `work/t-214/by-file.txt`) grouped by owning files, write
paths disjoint: T-327 (3D HUD overlays: wind arrow, radar, nameplates, labels), T-328 (effects, particles, smoke
trail), T-329 (bot pose, movie, scene objects; `packages/movie`), T-330 (renderer core, shadows, lighting, sky,
water, terrain; holds `match-engine.ts` and `pipeline.ts`), T-331 (React HUD, match glue, audio, codec). Each child's
oracle: T-214's gate shows no unaccepted site in its files on both clocks, 2 runs on one key; module tests, Classic,
MVP and restart pass. Accepted sites are proposed in each child file and moved into
`apps/game/e2e/allocation-sites.ts` by the orchestrator after validation (one writer for that file). T-314 itself
closes on the allocation check passing 3 real-GPU runs on one key, bound unchanged.
