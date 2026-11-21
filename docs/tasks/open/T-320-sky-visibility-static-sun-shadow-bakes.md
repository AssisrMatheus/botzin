# T-320: Terrain sky visibility and static sun shadow baked against the static BVH

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when, on the real GPU (headed agent-browser, RTX 3070):
  1. `global-illumination.md` oracles 2 (sky visibility against its CPU reference, including the bridge deck case)
     and 3 (terrain-only cross-check against the height-grid march) pass.
  2. `lighting-shadows.md` oracle 3 (static sun shadow against the CPU reference, wall and bridge cases, tiles equal
     one run) passes.
  3. `lighting-rebakes.md` oracles 3 (chunking does not change results, entry 11) and 4 (change and back, entry 11)
     pass. With no lighting change, 10,000 frames run no chunk of either bake (counters).
  4. `global-illumination.md` oracle 5 (a pit darker than flat ground, ambient only) passes on a frame inspected by
     eye before the ratio is set.
  5. The feature contract test and three Classic to Modern to Classic cycles pass (`frame.md`, "Oracles every feature
     task carries" 1-3). Memory and the heap return to baseline after three match restarts.
  6. Load-time cost of both bakes and the cost of one static sun shadow rebake are recorded with the run record.
- **Attempts:** 0/3
- **Depends on:** T-318, T-319; roadmap M-02 and M-03 (not yet filed)

## Objective

Bake the geometry-only sky-visibility texture once at load, and the static sun shadow at load and on each sun change
through the scheduler, both against the static BVH, so bridges, interiors and shapes occlude the sky and the sun.

## Done when

- [ ] Oracle items 1-6 pass on one run-record key

## Notes / evidence

- Specs: `docs/modern-rendering/global-illumination.md` section 2 (code sketch: WGSL through `wgslFn`, as the
  library's own example at `v0.9.18`), `docs/modern-rendering/lighting-shadows.md` section 2.
- Storage: `rgba8unorm` write-only (no core storage binding for `r8unorm`). The static sun shadow has display,
  target and previous copies, the sky visibility one.
- Fixed ray sets, hashed by texel, never by frame.
- Write paths: `apps/game/src/renderer/features/sky-visibility.ts`, `static-sun-shadow.ts`, their tests and CPU
  references, `work/t-320/`.

## Questions

## Attempt log

### T-458 (re-architect, 2026-11-20)

Built in T-458 (`ambient-grid.ts`, `ambient-bakes.ts`, `grid-sample.ts`): storage buffers instead of `rgba8unorm`
textures, the sky visibility as a geometry-only bake (one chunk a frame after the BVH), the static sun shadow as entry 11
with display, target and previous copies. Verified: GPU equals the CPU reference at the crease, under the overhang and
on open ground for both bakes, on the real GPU; the CPU references pass the flat, deck, crease and wall cases
(`ambient-grid.test.ts`); the crease and the overhang are darker than open ground in the frame. Left: the full-texel
comparison on world_1 and the bridge case on a map, the height-grid cross-check (the fallback is not built), oracles
3 and 4 of `lighting-rebakes.md`, the 10,000-frame idle counter, Classic to Modern cycles and restart memory: T-466's
batch.
