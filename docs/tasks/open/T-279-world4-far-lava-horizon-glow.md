# T-279: world_4's far lava and horizon glow as the original's

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the cause of world_4's brighter far lava and horizon glow (T-275 attempt 2, under the original's
  wind: crater-rim's left horizon strip x 150-250, y 400-450, port G and B +14..+20; bridges-lava's right horizon x 850-1000,
  y 300-450, up to +29 in G and B, x 700-800 up to -20) is found in the original's code and data (fog colour and ramp,
  the live volumes, bans, the lava texture at distance, the sun flare) and ported with a test, and those cells pass the
  cell rule with the wind-matched captures (`work/t-275/a2/`); other maps not worse; Classic 10/10.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

The last non-random gap on world_4's frames after T-261 (plume) and T-275 (wind). T-260 showed lava fogs like water;
measure before choosing.

## Done when

- [x] Cause cited (far plane; the glow cells are random smoke)
- [ ] Port and test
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
