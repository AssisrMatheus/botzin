# T-466: Modern rendering, closing phase (part 1: regressions, match, allocation, restart memory, known issues)

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** (1) `e2e/classic.ts` and `e2e/run.ts` through `tooling/run-record`, every failure split into "the
  milestone changed what all-`classic` draws or does" (fixed, exact rule) and "unrelated shell/UI drift or environment"
  (listed); (2) `e2e/modern-match.ts --mode shots` on world_1, iceland, swamp and `--mode motion` on world_1, all PASS;
  (3) `e2e/run.ts --mode allocation --settings ultra` before and after, the port's own sites compared; (4)
  `e2e/modern-match.ts --mode memory`: restarts at all-highest equal, settings cycles 2 and 3 equal to cycle 1, 0 console
  problems; (5) each known issue done or recorded with its reason
- **Attempts:** 1/3
- **Depends on:** T-451 to T-465 (merged on `modern-rendering` at `87c0af41`)

## Objective

Close the milestone's regressions and leaks before the batched validator: Classic unchanged, a real match at every
setting's highest level works on three maps with no console error, the canvas path allocates less, restarts and level
cycles return to their baseline, and the handoff's known issues are decided.

## Done when

- [x] Classic suite and default e2e run; milestone failures fixed (material audit, all-classic allocation sites)
- [x] All-highest match on world_1, iceland (rain), swamp (lightning): loads, shot, projectile glow, explosion light,
      0 console problems; motion vectors on a moving bot, no ghost trail under TRAA
- [x] Allocation profile of the all-highest canvas path, cheap sites fixed, residue reported
- [x] Restart memory: restarts and three settings cycles return every owned counter on world_1, swamp and iceland
      (part 2)
- [x] Known issues: GI rebake budget (ADR 0056), `STATIC_SUN_SHADOW_BUILT` (recorded, not flipped), sky precompile
      (gone), sky rebake entry 7 with a blend (part 2)

## Notes / evidence

Worktree `work/wt/modern-fix-a` (`modern/fix-a` at `87c0af41`), port 4371, adapter `nvidia/ampere` (real GPU), muted.
Evidence under `work/wt/modern-fix-a/work/t-466/` and `work/runs/<key>/`.

### Classic failures, two classes

Milestone, fixed (exact rule):

- Classic row 2 and e2e `[dev] materials` (2 checks): `sky:backdrop` (T-455 attempt 3), a sky mesh with its own TSL
  graph, hidden in Classic (`material.visible` false), was counted as an unfogged world material and a second custom
  graph. It draws nothing in Classic (row 1 readback 0/1 LSB). Added to the audit's environment owners
  (`e2e/materials.ts`), where it must still exist as a node material with its own graph.
- e2e `[dev] allocation` (real and manual clock): four port sites per frame in the all-classic match, all milestone code:
  `dynamic-resolution.ts` `frame` and `noteInterval` (`performance.now()` and closure doubles every frame, also in Off),
  `probe-gi.ts` `frame` (the same), `explosion-flashes.ts` `frame` (`for...of`). Fixed; gate PASS (key
  `87c0af41-44a928e471adbb17`, then the final run below).

Environment, not fixed: e2e `[dev] camera: port-ref.png saved beside each original` (the worktree has no
`work/t-087`, `t-089`, `t-093` folders). Shell/UI drift between `main` and this branch: none found.

### Match at all-highest (`e2e/modern-match.ts`, new)

Shots, key `87c0af41-05528bed6e949737`, `PASS modern-match summary: 13/13` (`work/t-466/shots-final/`): world_1,
iceland, swamp draw; the shot fires at step 77; one local light drawn for the projectile and the explosion (0 before);
bright pixels at the projectile 2422 / 104 / 18 (peak 255 / 252 / 215); swamp strike 273 bolt segments; 0 console
problems on each map. Frames viewed: blue projectile glow, yellow-white explosion bloom, iceland rain streaks.
Motion (`work/t-466/motion4/`): TRAA (`resolve.kind` `traa`), velocity view marks the walking bot (share 0.165, box above
0.000); behind the bot 0.02 % of pixels differ by > 24 LSB (p99 4 LSB) against the converged frame, control 3.5 %.

Fixed on the way (all-highest, after a restart): 10 to 14 WGSL errors per restart (`structures must have at least one
member`). Cause: a restart's `hud.clear()` disposes the nameplate layer and keeps using it; `dispose` dropped the bar
material from the screen-anchored registry (`hud-velocity.ts`), so the planar reflection (T-459) drew it with its
velocity override into a target without `output`. `markScreenAnchored` is idempotent and `nameplate.ts` registers the
material with every bar mesh. Found with the harness's `probe` mode (shader capture, then `Set.delete` stack).

### Allocation, all-highest, real clock (`--settings ultra`, keys `87c0af41-5a8ef84fbccccda2` before, `87c0af41-05528bed6e949737` after)

| Port site (B/frame)                                                                                               | before   | after    |
| ----------------------------------------------------------------------------------------------------------------- | -------- | -------- |
| `fog-volume.ts` `setFlashes` (tuple spread into `Vector4.set`)                                                    | 1707     | 0        |
| `sun-shadows.ts` `applyCascades` + `updateBefore` (refit every frame: TRAA jitter moved projection elements 8, 9) | 2846     | 0        |
| `hud-velocity.ts` `withoutScreenAnchored` (Set and Map iteration)                                                 | 271      | 0        |
| `depth-pyramid.ts` `updateBefore` (`for...of`)                                                                    | 182      | 0        |
| `volumetrics.ts` `readFlashes` (closure per frame)                                                                | 139      | 0        |
| `particles.ts` `frame` (closure doubles fixed; `performance.now()` and uniform stores remain)                     | 478      | 480      |
| local-lights `pool.ts` `selectLights` + `emit` (closures per call: a refactor, not cheap)                         | 542      | 581      |
| Clouds (`clouds.ts`, `clouds-volume.ts`, `clouds-math.ts`, `modern-sky.ts`; not in scope)                         | 450      | 429      |
| Liquids (`liquid-compute.ts`, `liquids.ts`, `liquid-params.ts` `hexColour`; not in scope)                         | 216      | 191      |
| **Port-own leaves, total**                                                                                        | **7861** | **2611** |

Page total about 528 KB/frame (37 MB/s): three.js r187's per-`render()` and per-`compute()` work (`painterSortStable`,
`customCacheKey`, `getForCompute`), unchanged and not port code. Texture filtering and particles' 60-frame sweeps no
longer make a closure, a `Set` or a one-element array per sweep.

### Restart memory (`--mode memory`, world_1, `work/t-466/memory3/`)

45 owned counters at all-highest, settled: restarts 2 and 3 equal restart 1. Fixed: window listeners +2 per Shadow or GI
round trip (`static-bvh.ts`: the build worker's listeners, now `once`). 0 console problems in all 15 phases. Still
growing per settings cycle (both directions): storage buffers +8 (29 MB each from Liquids), render targets +3, textures
+5, one `SkyViewLUT` mesh. Owners from `--mode leaks`:

- Liquids, +3 storage buffers (29 MB) per round trip: `features/liquids/liquid-compute.ts` makes `fft` and `foamField`
  (lines 115-118) and the ripple `heights` (line 398) with `instancedArray` and its `dispose` frees only textures and
  nodes; r187 frees a storage attribute only on `attribute.dispose()` (`Attributes.js:75-94`). Fix: `fft.value.dispose()`,
  `foamField.value.dispose()` and `heights.value.dispose()` in those `dispose` functions.
- Clouds, +1 storage buffer, +1 render target, +2 textures and a `SkyViewLUT` per round trip (`features/clouds/`).
- Anti-aliasing from all-highest, +2 textures and 2 small storage buffers: the round trip flips `ao.kind` GTAO to SSAO
  (rule `gtao-needs-temporal`); an AO-only round trip leaks nothing, so the SSAO rebuild in `ambient.ts` is the likely
  owner (`HYPOTHESIS`).

One-time residue (first all-classic start against all-classic after one cycle, report only): geometries 49 to 69,
storage buffers 1 to 32 (90 MB, mostly the above), textures 56 to 74.

### Known issues

- Ultra GI rebake budget: decided, [ADR 0056](../../adr/0056-ultra-gi-rebake-budget.md) (keep the latency-bound slice).
- `STATIC_SUN_SHADOW_BUILT`: not flipped; reasons in `lighting-shadows.md` ("Decided in T-466").
- `@pmndrs/sky` precompile failure: the `_precompilationState` page error of the earlier sink runs; fix-b's one-at-a-time
  warm-up removed it; none in this phase's match runs.
- Sky rebake as a scheduler entry with a blend: blocked by write scope (`sky.ts`, `ambient.ts`, `features/clouds/`).

## Questions

## Attempt log

### Attempt 1 (re-architect, 2026-11-21)

- **Final runs on the finished tree** (real GPU `nvidia/ampere`, muted, port 4371 for the match harness):
  Classic `PASS Classic summary: 10/10` (key `87c0af41-db2ab9dd6d82dd52`); default e2e 234 ok, 1 FAIL `[dev] camera:
port-ref.png` (environment: missing `work/t-08x` folders), allocation gate PASS (key `87c0af41-43ec04987dd7f2fb`);
  `modern-match` shots 13/13 and motion 3/3 (same key; motion: behind the bot 0.08 % of pixels > 24 LSB, p99 10, control
  4.7 %); memory 8/15 (restarts PASS, 0 console problems, cycles FAIL on Liquids, Clouds and the GTAO/SSAO switch).
- Unit: `bun test src` 2540 pass, 2 errors (`work/t-183/botzin.patch.exe` absent, exempt), 1 fail
  `src/renderer/loaded-world.test.ts` (also alone): its own browser times out waiting for a first frame before any
  audit; the same `materialChecks` pass in the e2e harness, so environment (a page outside the harness's real-display
  setup draws no frames here, `work/t-450/validator-wave-b.md` "Console"). graphics-presets 31 pass. `tsc` clean;
  ESLint clean on every edited file; `PASS doc-links check: 6558 citations in 1364 files, 403 Covers entries, 0 broken`.
- **Result per item:** 1 FIXED; 2 PASS (one defect fixed: the restart WGSL error); 3 FIXED (port-own 7.9 to 2.6
  KB/frame); 4 PARTIAL, blocked by write scope (Liquids, Clouds, `ambient.ts`); 5 three decided, the sky rebake entry
  blocked by write scope.
- **Unverified:** the GTAO/SSAO owner of the anti-aliasing leftover (`HYPOTHESIS`); the Liquids and Clouds fixes (not
  applied); iceland and swamp memory (world_1 only); the ADR 0056 rebake dip under a `sky` lever change; the match
  harness's `leaks` and `probe` modes are diagnostics with no oracle of their own.

### Attempt 1, part 2 (re-architect, 2026-11-21)

Tree `modern/fix-a` from `ec97b6e4` (the look agent's final work merged; the write fence lifted). Real GPU
`nvidia/ampere`, muted, ports 4371/4372; every session and server closed.

- **Item 4, memory: FIXED.** `--mode memory`, three restarts and three cycles of every setting (each up and back, then
  all at once), 15/15 on world_1 (key `ec97b6e4-b171cb2d68cdffe3`) and 30/30 on swamp and iceland. Owners found with
  `--mode leaks`, a WebGPU-level capture and the new `match.memoryCensus()`:
  - Liquids: `fft`, `foamField` and the ripple `heights` storage buffers (29 MB per round trip) now disposed.
  - Clouds: the SH's coefficient buffer; the library's PMREM and its three tables, registered before `sky.dispose()`
    (r187 frees a target's textures only for a target it has registered, and the library fills its PMREM by compute and
    may dispose a table it never drew); the warm-up compiles nothing for a disposed sky and frees the tables again after a
    late compile; r187 `_finishPreCompile` left the library's table as the renderer's target after an async compile, so
    a frame's output was drawn into it: `warmUp` restores the target.
  - The anti-aliasing leftover: refuted the SSAO hypothesis. An AA change rebuilds the Clouds (Ultra keeps history
    under the temporal resolve); the leftover was the same PMREM and SH, gone with the Clouds fixes.
  - The look agent's code added no leak; it added a per-frame allocation in the all-classic match (`syncActiveLook`'s
    `for...in` and keyed reads; the hemisphere intensity store), fixed.
  - The memory mode now settles on the gated counters (swamp's lightning moves render objects and uniform groups).

  | world_1 (owned counters)       | all-classic, first start | all-highest, restart 1 | restart 3   | after cycle 3 | all-classic after cycle 1 | after cycle 3 |
  | ------------------------------ | ------------------------ | ---------------------- | ----------- | ------------- | ------------------------- | ------------- |
  | geometries                     | 49                       | 95                     | 95          | 95            | 69                        | 69            |
  | textures (MB)                  | 56 (137.0)               | 144 (884.3)            | 144 (884.3) | 144 (884.3)   | 68 (137.5)                | 68 (137.5)    |
  | render targets                 | 14                       | 55                     | 55          | 55            | 14                        | 14            |
  | storage buffers (MB)           | 1 (0.15)                 | 102 (118.6)            | 102 (118.6) | 102 (118.6)   | 22 (2.3)                  | 22 (2.3)      |
  | live listeners, scene children | 15, 19                   | 15, 49                 | 15, 49      | 15, 49        | 15, 19                    | 15, 19        |

  The first start differs from every later all-classic reading by first use only: the effects' 22 storage buffers exist
  from the start (`effects.storageBuffers` 22 throughout) and get GPU memory at their first draw; the HUD radar and wind
  targets likewise.

- **Item 2 (part 1's blocked part), sky rebake: FIXED.** Rebake entry 7 (`sky-cube`, `ambient.ts`): the materials read a
  shown copy of the sky SH that the entry crosses to the clouds' live projection over `rebake.blendMs`; its kernels
  compile when built. Oracle `--mode skyblend` (the world_1 sink, `sky.elevationOffset` +20): 55 and 53 frames over 604
  and 609 ms, shown equal to live before and after; a mid-blend read-back is not taken (it stalled the page).
- **Item 3, allocation: FIXED.** All-highest, real clock (`--settings ultra`), port-own leaves 2611 to 1570 B/frame (part
  1 began at 7861): local-lights pool 581 to 100 (selection over the preallocated scratch, no closures), particles 480 to
  32, Clouds 485 to 395, Liquids 159 to 189 (sampling noise; the colour parse and constant uniform stores are gone). The
  page total stays about 517 KB/frame (three.js r187's own render and compute work). Key `ec97b6e4-83dd6bb5533d7827`.
- **Item 4, harness: FIXED.** `e2e/modern.ts` judges a level with the frame cap on (`low`: 30 fps) by its rate, in
  `--mixes` and in `--settings`. The shots check judges the glow against the frame before the shot (swamp's darker
  look peaked at luma 181).
- **Final runs:** Classic `10/10` (key `ec97b6e4-12c48aefe9ddb558`); default e2e: allocation gate PASS, only `[dev] camera:
port-ref.png` fails (environment: no `work/t-08x` folders here), key `ec97b6e4-b171cb2d68cdffe3`; `modern-match`
  shots 13/13 (`ec97b6e4-3c86b1717ac4d396`), motion 3/3 and skyblend 2/2 (`ec97b6e4-1313d52125a3d3b4`; behind the bot
  0.00 % off by > 24 LSB, blend 53 frames over 602 ms); `e2e/modern.ts` on the four sinks at `low`, `medium` and `ultra`
  with the shadow guard, 28/28, 0 console errors, `low` within 5 % of its 30 fps cap (`ec97b6e4-3c86b1717ac4d396`,
  `ec97b6e4-1313d52125a3d3b4`). Keys move with the docs written after each run (the diff is part of the key). Unit: 1671 pass in `src/render-kit/stack`, `src/scenes/match` and the
  harness's pure tests; graphics-presets 31 pass; `tsc` clean; ESLint clean on every edited file (five files edited by
  others carry lint errors: `additive-pass.ts`, `emissive-output.ts`, `emissive-decisions.json`, `water-reference.test.ts`,
  `world-fog-layers-node.ts`); doc-links PASS.
- **Unverified:** the skyblend oracle does not read the in-between SH (the entry's `mix` is the evidence); the ADR 0056
  dip timed under Claude in Chrome; the 32x32 MultiScatter and transmittance fixes are proven by the census and the
  memory runs, not by a mutation.
