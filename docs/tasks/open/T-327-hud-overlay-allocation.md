# T-327: No per-frame allocation in 3D HUD overlays: wind arrow, radar, nameplates and labels (T-314 child)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when all of these hold:
  1. T-214's per-site gate (`bun run e2e/run.ts --mode allocation` from `apps/game`, through `tooling/run-record`, real
     GPU) lists no unaccepted site whose port frame is in this task's write paths, on both clocks, in 2 runs on one key
     (real-clock sampling varies between runs: T-214 validation, 24 of about 310 sites).
  2. A site kept on purpose is listed under "Accepted sites (proposed)" below with a cited reason (allocated once per
     turn, or only on a change), never to get green; the orchestrator moves validated entries into
     `apps/game/e2e/allocation-sites.ts`. The gate's output for this task's files is read with those entries set aside.
  3. The module's own unit and parity tests, Classic 10/10 with no re-bless, MVP 7/7 and the restart suite (pools back
     to baseline, planted control still FAILs) pass. Logic, values and drawn frames unchanged.
- **Attempts:** 0/3
- **Depends on:** T-214 (the gate and the site list)

## Objective

The 3D HUD overlays (wind arrow, radar, nameplates and labels) allocate nothing per frame or per tick in steady-state play (owner rule, 2026-11-11: heap may grow
with the app; per-frame allocation in port code may not).

## Done when

- [ ] Gate shows no site of these files on either clock, 2 runs on one key (record paths)
- [ ] Accepted sites (proposed), if any, each with a cited reason
- [ ] Module tests, Classic 10/10, MVP 7/7, restart and planted control pass

## Notes / evidence

- Write paths (this task only; other T-314 children hold the rest of `apps/game/src`):
  - `apps/game/src/renderer/wind-arrow.ts`
  - `apps/game/src/renderer/wind-arrow-pose.ts`
  - `apps/game/src/renderer/radar.ts`
  - `apps/game/src/renderer/nameplate.ts`
  - `apps/game/src/renderer/nameplate-rules.ts`
  - `apps/game/src/renderer/world-labels.ts`
  - `apps/game/src/renderer/gui-font.ts`
  - `apps/game/src/renderer/trajectory-aid.ts`
  - Tests beside those files, `work/t-327/`, this file, `docs/mail/T-327.md`.
- Not writable: `apps/game/e2e/` (the gate is the oracle), any other child's paths.
- Site list: every entry in `work/t-214/*-clock-*.sites.json` (and the T-214 task's "Port-code sites" table) whose
  `frame` file is in the write paths; per-file totals in `work/t-214/by-file.txt`. wind-arrow.ts 8.8, radar.ts 8.7, nameplate.ts 7.9 KB/frame (real clock) lead the whole list; most are allocations inside three.js reached from these overlays, so look for per-frame object, material or render-target churn and extra render calls first. T-313 (labels, on hold) holds no files.
- How to fix: `docs/best-practices/threejs.md` "Memory leaks and object pools" and "Draw calls, instancing and
  animation": reuse scratch objects; pools with an owner and a cleanup path; no closures, arrays or strings created in
  render or tick paths; GPU paths over per-frame CPU loops. A rewrite keeps its source citations and passes the parity
  tests of the code it replaces.

## Accepted sites (proposed)

## Questions

## Attempt log
