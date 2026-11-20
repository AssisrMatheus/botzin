# T-321: Probe GI baked against the static BVH (`high`, `ultra`)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when, on the real GPU (headed agent-browser, RTX 3070):
  1. `global-illumination.md` oracles 6 (bounce present, zero difference FAILs), 7 (bake determinism and chunking)
     and 8 (no leak through a ridge; a probe inside a test box is relocated or switched off) pass.
  2. `lighting-rebakes.md` oracles 4 (change and back, entry 13), 5 (no pop for a sun change) and 6 (ten changes, no
     allocation after the first, memory back to the load value) pass.
  3. Per frame with no lighting change, the probe GI costs only its gather: no probe compute dispatch in 10,000
     frames (counters). The gather's on-minus-off GPU time per tier is recorded by `test:perf` at the ADR 0012
     reference clocks.
  4. A full `high` rebake at the default `rebake.frameBudgetMs`, from debounced start to the end of the blend,
     finishes within `rebake.maxLatencyMs`, measured. If it does not, the task records the measured time and
     proposes defaults, and does not raise the bound itself (the owner's open question in `lighting-rebakes.md`).
  5. The feature contract test, three Classic to Modern to Classic cycles and the Classic readback pass (`frame.md`,
     "Oracles every feature task carries" 1-3). Three match restarts return memory and the heap to baseline.
- **Attempts:** 0/3
- **Depends on:** T-318, T-319, T-320; roadmap M-04 and M-19 (not yet filed)

## Objective

Bake the terrain-following probe grid at load and on each lighting change (bounce passes, fixed ray sets, sky SH
misses, BVH any-hit sun visibility), blend it in through the scheduler, and shade every lit opaque material from it
through the GI context.

## Done when

- [ ] Oracle items 1-5 pass on one run-record key

## Notes / evidence

- Spec: `docs/modern-rendering/global-illumination.md` section 3. The relocation pass and the `ultra` hit-distance
  tiles are geometry-only (one copy, at load); irradiance has display, target and previous copies
  (`lighting-rebakes.md`, "Memory").
- Try r186's `LightProbeGrid` shading node first for `high` (`global-illumination.md`, "Why not reuse r186's
  `LightProbeGrid`"); switch to the port's own node if the box grid costs more than the stated share.
- Whether probe GI can come down to `medium` now that its per-frame cost is only the gather is measured here and
  reported, not decided.
- Write paths: `apps/game/src/renderer/features/probe-gi*.ts` and tests, `work/t-321/`.

## Questions

## Attempt log

### Note (re-architect, T-464, 2026-11-20): absorbed by T-464

T-464 built the probe bake and its scheduler entry 13; its `?feature=gi` frame check covers this task's oracle
(relocation, bitwise determinism of load, one-frame and chunked bakes, colour bleed, no leak, no pop) at GI quality
`high` and `ultra` (`work/t-464/smoke6-*`). This task moves to `done/` together with T-464 once T-464 is validated.
