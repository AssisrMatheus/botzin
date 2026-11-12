# T-257: The restart gate's first start counts every body detail level

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when Classic row 9 (restart memory, `e2e/mvp.ts` `measureRestarts`) passes 10 runs in a row with the cause
  of the first-start step found and fixed (not a looser gate), and the planted-leak control still FAILs.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

In 2 of 5 Classic runs (T-247 validation runs, `work/t-247/val/classic-1.log`, `classic-2.log`, 2026-11-12) row 9 failed
on a one-time step after the first start: `renderObjects.playerdts/bodymesh-Detail12:MeshBasicNodeMaterial 1 -> 2`,
`bodymesh-Detail18 2 -> 3`, `uniformBuffers 381 -> 385`, `programsSize 331404 -> 331423`, then flat over restarts 2 and 3.
Not a leak: the first reading misses render objects of body detail levels not yet drawn (`HYPOTHESIS`: which detail
levels the bots' distances select before the first reading). Find why and make the first start comparable (for example
warm every body detail level at boot as T-220 did for the statics).

## Done when

- [x] Cause found
- [x] Fixed; row 9 10/10 (runs c9-6..10, c9b-1..5); planted control FAILs

## Notes / evidence

- T-242 (`tasks/done/T-242-restart-item-respawn-timing.md`), T-220 (statics warmed at boot).

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Cause.** `renderObjects.playerdts/bodymesh-DetailN:MeshBasicNodeMaterial` is the projected shadow's silhouette pass
  (`projected-shadow-view.ts`: `scene.overrideMaterial = white`, a `MeshBasicNodeMaterial`; `renderBitmap` draws the caster from the slot's
  own orthographic camera, so each slot x mesh gets its own render object and 2 uniform buffers: `uniformBuffers +4` for two objects).
  The body shows one detail level per frame, chosen from the main camera's distance (`selectShapeLevel`, `shape-detail.ts`; the shadow's
  orthographic camera never re-selects: `lod.update` returns early for a non-perspective camera). A render object of a level is made
  the first time that pass draws it, so a first reading lacked the levels (12, 18) the bots had not been at yet; after restart 1 they existed
  and the counts were flat. Not a leak. The T-220 warm-up draws statics and the weapon only, never a bot's shadow pass.
- **Fix** (no gate change). `revealDetailLevels` (`shape-detail.ts`) shows every `role: 'visual'` detail node under a holder and stops its `LOD`
  `autoUpdate`, and returns the restore function. `projected-shadow-view.ts` `update` calls it once per caster, on its first update after
  `acquire` (`slot.warmed`), around one `renderBitmap`; the next normal bitmap overwrites the slot's target (`lastBitmap` is still
  `-Infinity`). It runs for every bot spawn, boot and restart alike, so the first start and every restart hold the same objects (a boot-only
  warm would have made restarts lower than the first start). Unit test: `shape-detail.test.ts` "revealDetailLevels".
  Baseline moved by the extra objects: `uniformBuffers` 381 to 422 (`c9-1.log`; geometries 99 to 102 also reflects other workers' changes).
- **Results** (`work/t-252/`): Classic row 9 PASS in `c9-6..10` and `c9b-1..5` (10 in a row, 0 page reloads), flat at 422 buffers, only
  `programsSize` steps once (346997 to 347016, as before). Before that batch: 4 passes then `c9-5.log` FAIL, a harness error from two
  page reloads (dev-cache template still being completed, T-252), no counter difference. Earlier 1 pass (`old/classic9-1.log`). Planted
  `--mode restart --plant --strict` FAIL (`planted-1.log`). Other Classic rows were not run, so no row moved (row 1 not touched, no re-bless).

### Validation (re-architect Opus, 2026-11-12)

- **Verdict: PASS.** Logs: `work/t-252-val/c9-1.log`..`c9-3.log`, `classic-full.log`, `restart-1.log`.
- Classic row 9: 3/3 PASS, 0 reloads. Full Classic: 10/10 PASS (HEAD `031575f`, docs-only past `94111ad`, plus uncommitted T-264
  files); row 1 passed at 0 LSB this run. The planted control FAILs (`planted-1.log`). In every reading each body
  detail level has 4 silhouette render objects (one per shadow slot), which confirms the cause.
- Nature of the fix: a port-side warm-up of WebGPU render objects, not original behaviour, and nothing drawn changes. The warm
  bitmap goes to the slot's target. In the same `update`, `prepareSlot` redraws that target, because `lastBitmap` is `-Infinity`
  and `bmpDim` is reset to 0 at `acquire`. Generic and supplied tiles do not sample the target. Classic frames are unchanged
  (rows 1, 4, 7 PASS). Allocation: `revealDetailLevels` allocates two arrays and a closure once per caster spawn. After
  `slot.warmed` the check is one branch per slot per frame with no allocation. `shape-detail.test.ts` 10/10.
- Latent gap: the warm-up does not check `holder.visible`. A caster hidden at its first update would be marked warmed without
  drawing, which is not the case today (bot holders are visible when added). It also relies on bot `SkinnedMesh`es having
  `frustumCulled = false`, because the warm draw aims at the slot's previous centre. Proposed task (low priority): "T-257
  warm-up waits for a visible holder and aims at the caster".
