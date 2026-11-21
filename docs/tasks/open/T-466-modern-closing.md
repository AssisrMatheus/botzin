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
- [ ] Restart memory: restarts PASS; settings cycles still grow from Liquids and Clouds (outside this worktree's
  write scope, reported below with the fix)
- [x] Known issues: GI rebake budget (ADR 0056), `STATIC_SUN_SHADOW_BUILT` (recorded, not flipped), sky precompile
  (gone); sky rebake entry blocked by write scope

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

| Port site (B/frame) | before | after |
| --- | --- | --- |
| `fog-volume.ts` `setFlashes` (tuple spread into `Vector4.set`) | 1707 | 0 |
| `sun-shadows.ts` `applyCascades` + `updateBefore` (refit every frame: TRAA jitter moved projection elements 8, 9) | 2846 | 0 |
| `hud-velocity.ts` `withoutScreenAnchored` (Set and Map iteration) | 271 | 0 |
| `depth-pyramid.ts` `updateBefore` (`for...of`) | 182 | 0 |
| `volumetrics.ts` `readFlashes` (closure per frame) | 139 | 0 |
| `particles.ts` `frame` (closure doubles fixed; `performance.now()` and uniform stores remain) | 478 | 480 |
| local-lights `pool.ts` `selectLights` + `emit` (closures per call: a refactor, not cheap) | 542 | 581 |
| Clouds (`clouds.ts`, `clouds-volume.ts`, `clouds-math.ts`, `modern-sky.ts`; not in scope) | 450 | 429 |
| Liquids (`liquid-compute.ts`, `liquids.ts`, `liquid-params.ts` `hexColour`; not in scope) | 216 | 191 |
| **Port-own leaves, total** | **7861** | **2611** |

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
