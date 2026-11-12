# T-258: Steep terrain walls shade as the original's do

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the cause of the lighter lower faces of steep terrain walls (world_5 `bridge-near` cells 150, 151,
  160-163, 203, 205, dL +24..+39; `north-spawn` cells 160 (-15), 185) is found in the original's code and data and
  ported with a unit or parity test of named inputs, those cells pass the cell rule (`work/t-233/` masks and capture), the
  other world_5, Islands and iceland frames do not get worse, and Classic stays 10/10 (moved rows viewed and reported).
- **Attempts:** 1/3
- **Depends on:** none

## Objective

T-233 attempt 1 (2026-11-12): the lightmap is byte-exact (T-229) and fog and fog volumes are ruled out (`?fogstart=500`
byte-identical; the ray stays above the 0..5 volume), yet the far mesas' lower faces are lighter in the port while the
original's are flat. `HYPOTHESIS`: terrain wall shading — texture blending or detail on steep squares, lightmap sampling
or filtering at the wall, the terrain's material order, or the blend domain (T-207/T-209/T-245/T-217 found linear-light
blends where the original blends 8-bit encoded values).

## Done when

- [ ] Cause cited from the binary or data
- [ ] Port follows it; test
- [ ] world_5 cells pass; no other frame worse; Classic 10/10

## Notes / evidence

- `work/t-233/` (frames, masks, scores), originals `work/t-229/world_5/frames/`; T-233 attempt 1 in its task file.
- world_4 `masked-rect` (T-234, 2026-11-12): 15 failing cells on lighter steep cliff faces, the same symptom (`work/t-234/`).

## Questions

## Attempt log

### Attempt 1, phase 1 (re-analyst, 2026-11-12): two causes, neither is "wall shading"; diagnosis only, no code changed

All scripts, frames and logs: `work/t-258/` (`capture.ts`/`capture4.ts`/`capture5.ts` are T-233's/T-234's capture with a probe that hooks `WebGPURenderer.prototype.renderObject` to reach the scene and hides objects; `model.py`/`model4.py` ray-cast the heightfield and rebuild the blender's texel and lumel; `lodtest.py`, `lodtest5.py`).

**Cause A, world_5 `bridge-near` (and `south-far`/`north-spawn` cell 185): the port draws the four grey swamp smoke plumes the original does not show. Not terrain.**

- Hiding the scene's `worldEmitters` group (`work/t-258/hide/hide-9.png`) takes `bridge-near` from 8 failing cells to **0 of 161** (`frame-compare cells`, T-233's mask file). Named pixels, port / port without emitters / original (RGB, 3x3 mean): (780,396) 166,139,117 / 139,103,67 / 139,102,65; (830,396) 103,104,102 / 85,85,83 / 83,83,83; (720,396) 225,177,130 / 212,158,98 / 206,157,93; (230,372) 152,119,93 / 137,97,61 / orig 140,101,63. Cells 203 and 205 (y 450) are a stretched streak of a quad of the emitter behind the camera (in the group's diff, `work/t-258/smoke-diff.png`), also gone.
- Per emitter (`work/t-258/per/`, node removed from the group): `acidsmoke_1` (139.1,-189.2,-76.8) restores the right-hand walls, `acidsmoke_3` (-30.0,-152.9,-85.4) the left; the `AcidSmoke` node (z 43) changes nothing there. Original minus port-without-emitters over the wall bases is +2/-2 per channel (`work/t-258`, left +2.1,+1.8,+1.5; right -2.1,-1.4,-1.1): the original has no swamp smoke in these four frames (south-far: the near left plume is the white block in `signed-south-far.png`), while its green `AcidSmoke` plume (z 43, above the 33.7 surface) is drawn where the port draws it (south-far right, north-spawn left).
- Not the terrain model: my rebuild of the base texel x lumel (`model.py`, same algorithm as T-103's `ref_base.py`, world_5 two layers metalplates2/dirty) gives (88,87,86) at (830,396) against the original's 83 and the port-with-smoke 103; the unlit blend ~116 x lumel 12/16 cannot reach 103 (no layer texel exceeds 126), so the port had an additive term, which is the smoke.
- Binary facts checked: `ParticleEmitter::addParticle` `bin:0x50ad10` is stock (`pos = point + dir * [datablock+0x50]`, `0x50af27-0x50af85`; `+0x4c` variance, `+0x48` velocity), the datablock unpack `bin:0x509580` reads `ejectionOffset` as a flag plus 16 bits / 100.0 (`0x5096ca-0x5096e1`, 100.0 at `0x72b6a0`), `prepRenderImage` `bin:0x509240` and `SceneState::isObjectRendered` `bin:0x5de250` equal stock `sceneState.cc` (box against 5 clip planes through `whichSideBox`). So offset 100, the box `[min(0,p), max(0,p)]` (`particleEngine.cc:1302-1310`) and the frustum rule are the same as the port's. **I could not find from the binary why the original shows none.** `HYPOTHESIS` ranking, each fits all four world_5 frames: (1) the original does not draw a node whose point lies below the mission area's `bottom` (swamp nodes z -77..-92 < `bottom 33`; `AcidSmoke` z 43 >= 33; world_4: MagmaSmoke z 70..90 < `bottom 141`, `volcano_smoke` z 259 above); the only readers of `MissionArea+0x68` I found are the point test `bin:0x497b60` (callers `0x4a1d41`, `0x4b5bbe`, `0x4e7a79`, player physics) and the wall renderer `0x497cc0`, none touch particles; (2) the nodes below their water surface and an eye above it are never visible because the water image (drawn after them) covers them in the original: same data, would mean the water draw covers more than its own pixels (`UseDepthMask 1`, `world_5.mis:578`); the port draws it as a transparent mesh with `depthWrite` off (`water.ts:415-421`); (3) the original's scope or ghost rules. No original frame of swamp, metalworld_2 or the world_4 MagmaSmoke nodes with the eye above exists to split them; `work/t-229/world_3/frames` (bubbles under a 291.8 surface, bottom 17 or the like) and swamp/metalworld_2 original frames, if T-235/T-236/T-237 capture them, would.
- **Port plan A (not yet done, needs the owner's decision on the rule):** the cheapest change that reproduces all four frames is in `apps/game/src/renderer/world-emitters.ts` `render`: do not show a node whose emission point is below the water plane it is drawn before (`aheadOfWater`, the swamp case) when the eye is above that plane, or, if hypothesis (1) is chosen, below `MissionArea.bottom`; the rule must come from the binary before it lands (needs a debugger read of the original or a decompile of the water draw `bin:0x6296c0` and the translucent draw), so this is a phase-2 question, not a fix to write blind. Test: `world-emitters.test.ts` with world_5's nodes (z -77, 43) and an eye at 68 (expect swamp hidden, acid shown) plus the cell rule on the four frames.

**Cause B, world_4 `masked-rect` (15 cells, 300-400 px band along the cliff edge, `signed-w4.png`): terrain, and it is the detail pass's weight, not the wall's texture or lightmap.**

- Hiding every top-level scene child in turn (`work/t-258/w4b/`, 13 shots) changes the failing count only for the terrain mesh (all 161 cells then fail, as the terrain is gone); `worldEmitters` hidden leaves 16 (`work/t-258/w4/hide-all.png`): not emitters.
- The affected pixels are the near cliff (distance 20-38) on a single layer (`rock`, alpha 255; `model4.py`), so no blend is involved. Port/original = 1.13-1.18 at 28-38 units and 1.05-1.09 at 20-25 units (row 250: (320..368,250) 1.14,1.13,1.16,1.15; table in the session; `lodtest.py` mean 1.134 over 364 pixels), but 0.97-1.04 at 80-94 units. The lightmap is not it: moving the port's lightmap by 0.25 lumel (its half-texel convention, `scene-lighting.ts` `coords`) or +-3 lumels correlates -0.3 and worse with the ratio.
- `lavadetail.png` has mean 0.843 and `detail2.png` 0.776 (above 0.5), so the detail factor `2*(T*c + 0.5*(1-c))` is `1 + c*(2T-1)`: it **brightens** by up to 1.69 / 1.55 near the camera, and any error in `c` shows directly. Port `c` is per fragment from the true distance, `(60 - d)/60` (`terrain-detail.ts`). Solving the original's `c` from the ratio gives `c_orig` 0.17 at d=35, 0.32 at 28, 0.5 at 22 (about half the port's 0.42, 0.53, 0.63), i.e. an apparent fade distance 41-44 instead of 60.
- The original computes `c` per vertex of its level-of-detail triangles and lets GL interpolate it (T-099: `bin:0x6263f8-0x62646c`; T-105: far chunks drawn as one fan over the chunk corners and centre, `bin:0x620010`, stock `terrRender.cc:426-458`). On a planar cliff the chunk's height deviance is small, so it is drawn at a coarse level and its vertices are 8-32 units from the pixel; `c` is then interpolated between vertices that are farther than the pixel (the distance is convex, so the interpolated `c` is lower). Test (`work/t-258/lodtest.py`, no free parameter but the fan size): predicted ratio from per-vertex `c` on a 4x4-square chunk fan (corners and centre, barycentric) against the measured ratio: **mean 1.094 (measured 1.134), correlation 0.61, rmse 0.060**; per fragment 1.010 / 0.38 / 0.134 (fan of 1 square), 2 squares 1.040 / 0.66 / 0.103, 8 squares 1.003 / -0.01 / 0.143, 16 squares 0.977 / -0.64 / 0.172. The same test on world_5 `bridge-near` (emitters hidden, distance < 58, `lodtest5.py`, detail2): measured 1.039, 4-square fan 1.055 with the lowest rmse (0.033 against 0.046 per fragment). `HYPOTHESIS` until the level rule is ported: the true level varies per chunk (heightDeviance, distance), which would raise the correlation; the numbers say the per-fragment weight is the discrepancy and the chunk LOD is its source.
- This also explains the earlier T-099 residuals (near ground off, "original darkens only within 12-20 units", the fitted 0.25 multiplier removed) and why T-099 found per-vertex weights over the _full-resolution_ grid too bright: the port's grid is not the original's LOD triangulation. Related task: `T-112-terrain-chunk-lod.md` (open), `T-105`.
- **Port plan B (phase 2):** (1) Rust `packages/terrain` (or `terrain-view`'s pure layer): port the chunk level rule from `bin:0x620010` (`emitTerrChunk`: `heightDeviance / mPixelError` against distance, `mPixelError` from `pref::Terrain::screenError` 4.0 set at `bin:0x6258dd..0x62591e`, stock `terrRender.cc:426-458`), plus the chunk `heightDeviance` table build (stock `TerrainBlock::buildGridMap`/`GridChunk`), as a pure function of camera and heights, with a unit test of named chunk levels against the stock rule's closed form. (2) `apps/game/src/renderer/terrain-detail.ts`: replace the per-fragment `weight` by the original's: weight evaluated at the level's fan vertices (corners and centre of the chunk, or the level's triangulation) with the existing `detailWeight` (haze included) and interpolated across the triangle; in TSL read the heightmap in the fragment (a height texture the terrain factory already builds for the mesh) to get the five vertex positions of the fragment's chunk and barycentric weights, so no CPU per-frame loop. Keep `detailBlend` and the rest. (3) Tests: `terrain-detail.test.ts` pins the interpolated weight at named pixels from `work/t-258/lodtest.py` (world_4 `masked-rect` (336,250), (368,250), (320,350); world_5 `bridge-near` (400,420)); the cell rule on world_4 `masked-rect` (15 -> 0), world_5 `bridge-near` after plan A, and no regression on Islands/iceland/world_1 (T-099's reference ratios) and Classic 10/10. Risk: if the level rule alone does not reach rmse < 0.03 on those pixels, the per-vertex `c` must also use the original's vertex set exactly (the fan of `bin:0x620010`); T-112 would then be the prerequisite, and this task blocks on it.
- **Net:** the task title's premise (steep walls shade differently) is wrong for world_5 (smoke emitters, a T-225 port question) and only half right for world_4 (the detail weight on near steep faces, from the missing chunk LOD). Do not change the terrain texture blend or the lightmap sampling: both are ruled out above for these cells.

### Attempt 1, phase 2 note (re-analyst, T-112 attempt 1, 2026-11-12): cause B is half the LOD

T-112 ported the chunk level rule and the original's triangles and wired the per-vertex detail weight (`work/t-112/`, `T-112-terrain-chunk-lod.md`). world_4 `masked-rect`
15 -> 8 failing cells, world_5 `bridge-near` 5 -> 3 (same build, LOD off against on). The hit chunk of the cliff band is level -1 (deviance 398-803 raw), not a coarse fan:
the gain comes from the steep full-grid triangles (per-vertex c 0.375 against 0.453 per fragment at (336, 250)); port/original at the band is 1.09-1.14, from 1.12-1.20. What is left
(cells 28, 49, 90, 91, 111, 132, 153, 187; +10..+17 luma) is not the triangulation: the original's implied c at 30-35 units is 0.17-0.32 against the port's 0.33-0.43 (an apparent fade
distance of 44, `HYPOTHESIS`: the weight's scale or the detail texture's contrast differs, not the vertex set). That is the next question for this task.

### Closed as split (orchestrator, 2026-11-12)

Cause B (detail weight per vertex) was ported by T-112 (world_4 `masked-rect` 15 -> 8 failing cells, validated); the
remaining excess at 30-35 units (apparent fade 44 against 60) stays a `HYPOTHESIS` in T-112's notes. Cause A (smoke below
the water) moves to T-266. Nothing of this task's own remains.
