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

### 2026-11-16 orchestrator: gate rule v2 (T-333), owner decisions

The re-architect's ruling (`work/t-314-gate/proposal.md`): about 80% of the sites that printed "0 KB/frame" recur
across the window (all of them on the manual clock), so they are per-frame or per-tick allocation, not one-offs; the
flat "tier-up boxing" residue is allocation by optimised code and is removed, not accepted. Rule v2: a per-frame
marker gives every sample a frame; ONE-OFF (all samples in one frame) never fails, SINGLE and RECURRING fail unless
accepted; accepted sites carry `maxFrames` and a cited trigger; a reload or hot update makes a run INVALID. Owner
(2026-11-16): settle counted in frames (6 s and 3000 drawn frames) approved; a `warm-up` acceptance kind approved with
both checks; asked whether to run the gate on a built server (T-333 measures it). T-333 implements v2; the children
T-327 to T-331 resume under it, their oracles then read "no unaccepted SINGLE or RECURRING site of these files".

### 2026-11-16 orchestrator: lever check to settle at batch validation

T-333's validator ran `--mode levers` on the shared tree (`work/runs/0b22109-6b4538b0b51004f5/t333-val-levers.log`):
"list() and toJSON() read every lever, with source" FAILs in dev and debug (it expects the 4 test levers, the page
lists 64 game levers). No earlier `levers` run record exists, so whether HEAD passes is unknown. The batch validator
of T-327 to T-331 runs `--mode levers` on HEAD (git export under work/) and on the tree, and attributes a difference
to the child that registered levers at that page (INV-LEVERS-001).

### Closed as superseded (owner, 2026-11-19, session 9)

The owner approved closing this task as superseded: its children T-327 to T-331 are done, T-400 took over its
scope and is done (V13, V14 PASS), and the owner's 2026-11-19 allocation rule (`AGENTS.md`, "Avoid per-frame and
per-tick allocation") retires its zero-allocation target. The allocation gate passes on both clocks on the final tree
(`work/runs/351a8d8-22c36367338c4c5c/f12-alloc1.result`, `f12-alloc2.result`).
