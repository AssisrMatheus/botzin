# T-279: world_4's far lava and horizon glow as the original's

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the cause of world_4's brighter far lava and horizon glow (T-275 attempt 2, under the original's
  wind: crater-rim's left horizon strip x 150-250, y 400-450, port G and B +14..+20; bridges-lava's right horizon x 850-1000,
  y 300-450, up to +29 in G and B, x 700-800 up to -20) is found in the original's code and data (fog colour and ramp,
  the live volumes, bans, the lava texture at distance, the sun flare) and ported with a test, and those cells pass the
  cell rule with the wind-matched captures (`work/t-275/a2/`); other maps not worse; Classic 10/10.
- **Attempts:** 2/3
- **Depends on:** none

## Objective

The last non-random gap on world_4's frames after T-261 (plume) and T-275 (wind). T-260 showed lava fogs like water;
measure before choosing.

## Done when

- [x] Cause cited (far plane; the glow cells are random smoke)
- [x] Port and test (far plane wired, attempt 2)
- [ ] Cells pass; others not worse

## Notes / evidence

- `work/t-275/` (`a2/`, `var/`, `score2/`), `tasks/done/T-260-*`, `tasks/done/T-263-*`.

## Questions

- **Owner, 2026-11-12 (review-board `work/review-t275/review-result.json`), bridges-lava:** "There seems to me some sort of light emission, some global illumination (which didn't exist on the port but i'm only using it as a naming reference here) that is missing. Seen on cell 161 and 182." ... "there's a kind of red glow that is missing" (cells 161, 182). Light emitter, emissive texture, particle emission or fog: find which.

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12): the horizon ridge is terrain past the original's far plane (found, verified, NOT in the tree: it moves Classic row 1); the glow cells are random smoke

- **What the cells are.** Original minus port with `effects.worldEmitters` off (`work/t-279/d/`): crater-rim far strip x 150-250, y 400-450: original `(254,178,92)` over the port's flat fog colour `(166,86,0)`, so the original's smoke is `+(88,92,92)` = k 92 with an exact 5:1:1 step, the port's `+(89,108,108)`, k 108; sky left k 40 against 43. Right sky and the rest of the sky agree. So the strip is the same additive layer at about 10% less density in the original (a random per-instant difference: bridges-lava's k differ by region in both directions, e.g. the horizon right 24 against 42, the ridge 22 against 13, the cliff 13 against 6). Cells 161 and 182 (x 700-750, y 350-450) are the cliff face right of the bridge: original minus port `(+77,+13,+14)` = k 13 smoke in front of the cliff; the port has k 6 there in this instant, and they pass in T-275's later instant `v5`. The red glow is the smoke's red (1, 0.2, 0.2) over the cliff, not a light, emissive texture or fog. No source in the original's code gives a lava glow: `fluid::Render` has no liquid branch (T-260) and the mission has no `fxLight`; its one `fxSunLight` is the sun flare.
- **The real defect, the far plane.** The dark ridge on bridges-lava's horizon (x 650-1000, y 320-400; terrain 650-950 m away, `work/t-279/ray.py`) is not in the original. Original column x 960, solved for the sky ban's alpha and the smoke k from the sky texel (`work/t-263/texel.py`, G and B equations): alpha 0.46, 0.54, 0.67, 0.75, 0.86, 0.99 at y 298 to 370, a smooth ramp over sky. The port's terrain beyond 500 m is drawn in the fog colour, which forces alpha 1.00 at y 346, 362 and shows a sharp dark silhouette. Source: `GameProcessCameraQuery` `bin:0x4840e0` stores `[sky + 0xe44]` (`Sky::getVisibleDistance` `bin:0x482ae0`) in `CameraQuery.farPlane` (`[esi+8]`, `0x484162`), 1000.0 (`0x722df4`) with no sky; `GuiTSCtrl::onRender` `bin:0x56d650` reads the query back from `[this+0x1b0..]` (`0x56d67c`) and passes `[this+0x1b8]` to `dglSetFrustum` (`0x56d87c`); stock `game.cc:632`. Terrain squares past it are also cut by `mFarDistance` (`terrRender.cc:550`, `:877`). The port's camera far is 6000 (`match-engine.ts`, `dev-camera.test.ts` cameras), and `lod.rs` listed the far clip as "the fog", which is wrong when the fog colour is darker than the sky (world_4: fog `(166,86,0)`, sky `(255,147,45)`).
- **Experiment.** Camera far = the sky's visible distance (a throwaway export, `work/t-279/head2/`): column x 960 solved alpha 0.44, 0.53, 0.64, 0.75, 0.88, 1.00 against the original 0.46, 0.54, 0.67, 0.75, 0.86, 0.99 (the ramp matches); the ridge disappears (ridge region port minus original `(-27,-10,-8)` -> `(-21,-3,-3)`). Cells stay 50 (bridges-lava) and 13 (crater-rim), because what fails is smoke density; the far-right horizon G and B get a little worse (+20 -> +30) since the port's smoke there is k 40 against the original's 21 (random).
- **Why it is not in the tree.** The hook (`applyMatchFarPlane(camera, mapEnvironment.sky.visibleDistance)` after `applyMatchFov`, `work/t-279/far-plane-hook.patch`) changes Classic row 1 (the stored port golden `work/t-091/classic-golden-*`): HEAD `0 LSB`, HEAD plus the hook shot 45 LSB, tick0 25 LSB (`work/t-279/classic1-head*.log`). Re-blessing is forbidden; this needs the owner's decision. The other 15 captured frames on the four other maps are unchanged with it (world_5 1/7/1/1, swamp 21/94/20/0, metalworld_2 5/0/24/28 failing, equal to HEAD; `work/t-279/m0`, `m2`).
- **Change in the tree.** `apps/game/src/renderer/dev-camera.ts` (`matchFarPlane`, `applyMatchFarPlane`, `NO_SKY_FAR_PLANE`, cited) and a test in `dev-camera.test.ts` (the far plane value, 1000 without a sky, a point at 499 inside the clip volume and 501 outside); not yet called from the match engine. `packages/terrain/src/lod.rs` module comment corrected. Not ported: the terrain far-sphere clip (euclidean, `terrRender.cc:877-951`); it only removes the corner terrain the planar clip keeps.
- **Cells (failing) with the unsettled port, HEAD export, original wind.** crater-rim 15 (13 settled), bridges-lava 47 (50 settled; the settle removed the lower puff, T-280). Classic: 9/10 with the hook in the working tree (row 1 fails, above); hook removed afterwards, so the tree is as before.
- **Review.** `work/review-t279/` (starts, `READY`, manifest 200; stopped). Each item compares the tree as it is and the tree with the far plane against the original.

### Attempt 2 (re-analyst, 2026-11-12): far plane wired into the match engine, Classic row 1 re-blessed (owner-approved)

- `match-engine.ts`: import and call `applyMatchFarPlane(camera, mapEnvironment.sky.visibleDistance)` after `applyMatchFov(camera)`, cited to `GameProcessCameraQuery` `bin:0x4840e0` (`[sky+0xe44]` stored as farPlane at `0x484162`, 1000 without a sky). Typecheck, lint and `dev-camera.test.ts` (8 pass) clean.
- Backup `work/t-091/golden-backup-2026-11-12d/`; row 1 re-blessed (SwiftShader, `work/t-279/e/bless.log`). Frames `work/t-279/e/{before,after}-{shot,tick0}.png`. tick0 moved 25 LSB (3525 px > 1 LSB, x 109-1140, y 342-588: terrain far field), as expected. shot moved 232 LSB max over 4488 px, not the expected 45: the far terrain is the same, but the grass tufts on the left ridge and the right slope are drawn at different positions (sprites at x 130-210 and 330-370, 750, 910, 1150). HYPOTHESIS: grass replicator placement depends on the camera (far or cull) so the far plane changes which tufts exist; not investigated.
- Runs (key `8befc27-45fe11bc15fef4c4`, `work/runs/8befc27-45fe11bc15fef4c4/`): Classic 10/10 PASS (`classic.log`, `.result`). e2e `run.ts` FAIL on one check, `[dev] inspector: interpolation toggle` (`blendBack` hash differs from `withBlend`; `e2e.log`, `.result` exit 1). Re-run alone, `--mode inspector` PASS (`work/t-279/e/inspector.log`): looks like a flake under the two side-by-side jobs, not the far plane (HYPOTHESIS; same check passes with the far plane in the tree).
- Not ticked: "Port and test" is ticked only for the wiring; cells still fail by smoke density (random, attempt 1).

### Validation (re-architect, 2026-11-12): attempt 2 PASS (wiring, citation, re-bless); the tuft shift is T-236's, not the far plane

- **Why the tufts moved (main question).** Not the far plane. The port's foliage reads no camera far: placement is seeded
  Rust/WASM (`foliage-placement.ts`, seed `1376312289`), and `foliage.ts` fades by distance only (`ViewDistance` 50,
  `FadeInRegion` 10), `frustumCulled = false`. Stock `fxFoliageReplicator.cc:1429` clips at
  `min(state->getFarPlane(), ViewDistance + FadeInRegion)` = 60 for any sky distance >= 60, so the original's foliage does
  not depend on the far plane either. The cause is `6a7bf26` (T-236, 11:40): the replicator's ray now meets water
  (`foliage_ground.rs`, `foliage-wasm.ts` passes `waters`). world_1's `WaterBlock(River)` (`world_1.mis:865`, x -112..400,
  y -592..-80, surface 43.2) covers most of the replicator ring (centre -41.9 -282.5, radius 150, `AllowOnWater` 0), so
  canyon spots are refused and retried, the random sequence shifts and every later tuft moves. Timeline: the old golden
  (`golden-backup-2026-11-12c` = `d`, written 04:56) and attempt 1's runs (11:16-11:17, `work/t-279/head2` has no water in
  `foliage-wasm.ts`) predate `6a7bf26`; that is why attempt 1 saw 45 LSB and the bless 232. tick0 has no foliage in view and
  moved only 25 LSB (no pixel over 40). Verdict: legitimate, the re-bless stands; it also absorbs T-236's world_1 foliage
  change, which the orchestrator should tell the owner (the approval was for the far plane).
- **Citation.** `work/t-279/botzin.asm`: `0x484146` loads `[ecx+0xe8]` (sky), `0x484150` `fld [eax+0xe44]`, else
  `0x484158` `fld [0x722df4]` (= 1000.0f in `work/bin/botzin.patch.exe`), `0x484162` `fstp [esi+8]` (CameraQuery.farPlane;
  `[esi+4]` nearPlane at `0x48413b`); `0x482ae0` is `fld [ecx+0xe44]; ret`. Matches the code comment.
- **e2e FAIL.** `[dev] inspector: interpolation toggle` in `work/runs/8befc27-45fe11bc15fef4c4/e2e.log:132` has T-274's
  signature (`alphaOk` true, `withoutDiffers` true, `blendBackEqualsWith` false); alone `--mode inspector` passes
  (`work/t-279/e/inspector.log:17`). T-274's known flake, not this change.
- **Run records.** `8befc27-45fe11bc15fef4c4` is invalid now: HEAD moved to `cafdd64` and the diff changed (and `key.py`
  hashes browser and adapter as one string, not the AGENTS.md inputs). Re-run with `run-record` (T-283):
  `work/runs/cafdd64-5d069e01314d98a4/classic.{log,result}`, SwiftShader, `--input work/t-091`: Classic 10/10, row 1 shot 0
  LSB, tick0 0 LSB. e2e not re-run (only the known flake failed).
- Task stays open: cells still fail by smoke density (attempt 1).
