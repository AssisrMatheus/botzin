# T-289: deadcolony's upper sky band at rocks-terrain and bda-spawn

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the upper band of `rocks-terrain` (+14..+21) and the upper sky of `bda-spawn` (-13) are traced to sky, fog
  volume or terrain haze in the original's cited code and data, fixed with a test, and those cells pass the cell rule.
- **Attempts:** 2/3
- **Depends on:** T-238

## Objective

deadcolony's upper sky band at rocks-terrain and bda-spawn, ported from the original's code and data.

## Done when

- [ ] Cause cited from the original's code or data
- [ ] Port and test
- [ ] Oracle passes

## Notes / evidence

- Filed by the T-223 orchestrator, 2026-11-12. Source: T-238 attempt 1 follow-up (2).

## Questions

## Attempt log

### Attempt 1 (2026-11-12, re-analyst) - cause found; port not done (outside my write paths)

- **bda-spawn's upper sky is not sky.** Port-only clock scan (`work/t-289/scan.ts`, `cap.sh`, `fit.py`, `regress.py`; `match.capture(s)` at 118 flare clocks, mean of the cells x250..500, y50..200): `mean(s) = b + k * colour(s) * brightness(s)` fits to 0.35 levels, with `b = (109.7, 109.6, 89.5)` = the fog clear colour `(110,110,89)` (`fogColor .43 .43 .35`). So the sky there is the clear colour plus the sun flare only: at 30 degrees up the box and clouds are clipped (lower ban 310 = `sphereHeight`, `skyBans` at z 143.4: `lower = upper = 310.27`, `alphaUpper .46`; stock `Sky::render` and `calcAlphas_Heights` `bin:0x611d90`, `0x60bed0`, constant `0x728c88` = 0.2, all equal the port) and `skyClouds.enabled=0` changes no pixel (`work/t-289/noclouds/bda-spawn.png` equals `work/t-238/frames/bda-spawn.png` at six sample pixels). Sky box texels there are 50..89 grey, below the fog colour, so neither box nor clouds can be the +16.
- **Original is about 2x the flare the port can draw.** `(original mean - b) / k` = 1.03, 0.85, 0.81 against a single flare's maximum `colour * brightness` of 0.49, 0.47, 0.35 (colour keys `AZA` 10 s, min `.25 .2 .2` max `.56 .54 .4`; brightness `AZAGAGAZA` 60 s, `.8..0.9`). Any flare phase leaves the port `-8.7` mean per cell at best (`fit.py`), so the phase (T-259) cannot close it. Cause, `HYPOTHESIS` strongly supported: deadcolony is the only mission with `FlareTP = "1"` (`work/scripts/embedded/base/data/missions/deadcolony.mis:310-320`; the other flares are 0, swamp, metalworld_2, world_2 and world_5 have none). `fxSunLight::TestLOS` (`bin:0x5001a0`, stock `fxSunLight.cc:1942`) passes in third person when `mFlareTP`, so the **local** flare (sort type 5, no depth test, same additive `BlendMode 2`, `LocalFlareBitmap lightFalloffMono`) draws over the remote one. The port draws only the remote quad (`sun-flare.ts:24-26`; `flare.rs` has `local_scale` but `rule.frame(.., false)` never gives line of sight). Prediction on the existing frame: port + a second equal flare (`fog + 2 * (port - fog)`) moves the sky cells' mean delta from `(-15.5, -11.5, -13.0)` to `(-3.9, -0.5, -3.4)` (bound 13; one cell 23.6, the sun's peak, where the phase matters).
- **rocks-terrain's band is the `chunkobars.dts` scaffold, not sky.** Sky pixels there match (`(300,80)` 110/111); the delta is on the bars (e.g. `(500,120)` port 55,54,44 against 45,44,40; `(560,70)` 23 against 14): `TSStatic` `~/data/shapes/Rubble/ChunkOBars/chunkobars.dts` at `33.5272 -186.016 30.2674` and `68.4929 -138.2 39.0444` (`deadcolony.mis:405-428`, `receiveSunLight 1`, `receiveLMLighting 1`). A shape's lighting or fog (T-288 territory), not found here. The rocks scan failed twice for scripting reasons (page reload while others edited `match-engine.ts`).
- **Swamp: not one rule.** Swamp has no `fxSunLight` (the grep above), so T-273's +12..+15 is not the local flare; noted in T-273.
- **Not done:** the port (draw the local flare when `FlareTP`, with `TestLOS`) lives in `sun-flare.ts`, `flare.rs`, `world-effects.ts`, `map-environment.ts`, outside the sky paths I may write. Proposed follow-up: a task for the local flare (needs `TestLOS` read from `bin:0x5001a0` and a ray cast from the eye to the sun position in the sim's world), then re-score bda-spawn's sky cells; a second for the rocks-terrain bars. Run records: ad hoc scripts on SwiftShader-less real-GPU session defaults, no `run-record` yet (captures, not suites). Boxes unticked: oracle not met.

### Attempt 1, continued (2026-11-12): the local flare ported; oracle not met

- **Evidence for the local flare (REA, Ghidra 12.1.2, `work/bin/botzin.patch.exe`).** `fxSunLight::renderObject` `bin:0x5004e0`: the sort type (`param_2 + 0xc`) 5 is the local flare, 6 the remote; the elapsed time and `AnimateSun` (`bin:0x4fe2b0`) run on the remote only; the local flare takes its texture from `+0x25c` (remote `+0x260`), disables the depth test (`0x901f48` for the local, `0x901f90` for the remote) and uses `TestLOS` `bin:0x5001a0` to move its fade `+0x26c` by `elapsed / FadeTime` (`+0x2ac`) up while in sight, down otherwise, then multiplies the radius by it (`fStack_120 = fade * radius`, `0x5006f4..`); colour `+0x344..0x34c`, rotation `+0x358`, size `+0x35c`, blend switch on `+0x2b0` (mode 2 is `GL_ONE, GL_ONE`, `bin:0x5007a7`). `TestLOS` reads `+0x291` (`FlareTP`) in `if (isFirstPerson() || FlareTP)` (`bin:0x5001a0`), then casts from the control camera's eye to the sun position (`+0x270..0x278`) and returns "no hit". `AnimateSun` `bin:0x4fe2b0` with `AnimSize 0` sets size `+0x35c = FlareSize` (`+0x2a8`) = 2 here.
- **Port.** `sun-flare.ts`: for a mission with `FlareTP` a second quad, no depth test, half-size = the remote one times `localScale`, same colour, centre, rotation and blend, drawn after the remote one, reading the frame so it adds over it; line of sight from `SceneView.lineOfSight` (the sim's `botzin_sim_cast_ray` over terrain and statics, wired in `match-engine.ts`, 3 lines) toward the previous frame's sun direction, eye = the render camera. Other missions: no second quad, no cast. `flare.rs` needed no change (it already ports the fade). Tests `sun-flare.test.ts` (3 new: FlareTP 0 has no local quad and casts nothing; FlareTP 1 gives no depth test and half-size `0.5 *` the remote's at `localScale .5`; the cast goes from the eye toward `+Y * 799.2` in Torque axes, clear / blocked / no cast function).
- **Result (SwiftShader-free real-GPU capture session, `work/t-289/after/`, `work/t-289/score/`).** bda-spawn failing cells 88 -> 16 (before: `work/t-238/score/bda-spawn.txt`; the floor and walls are gone from the list only because... they are not: see T-287); the sky cells now fail with the sign split `+27 / -13`: the left cells (x 200 to 300) too bright, the right ones (x 450 to 500) too dark. bdd-flare and bdb-lightning stay 0 failing, rocks-terrain 18 as before.
- **Why the sky cells still fail (measured, not ported).** The port reports (capture `work/t-289/eff/capture.bda-spawn.json`) flare centre at screen (-17, -41), half-size 499.5 world = 532 px, colour `(.42 .40 .31)`, `localScale 1`. The original's glow (row y 80, original minus fog colour, R: 50 / 40 / 31 / 21 / 13 / 3 / 1 at x 250 .. 700) is one cone with its edge near x 640, no kink at the port's edge (x 505): radius about 668 px, 1.26 times the port's, so the original draws its flare(s) larger than `size 2 * dist / pixelScale / 2` says (`HYPOTHESIS`: its `dglGetPixelScale` or distance differs, `pixelScale` about 1.27 instead of 1.6, or the size is 2.5). A radius error of this kind also explains why doubling the port's quad cannot match the shape. Next step: read `bin:0x463f70` (`dglGetPixelScale`) and the distance term at `bin:0x5004e0` on deadcolony.
- **Checks.** `bun test` sun-flare, effects, scene-objects pass; tsc, eslint and prettier clean on the four files. Classic `--rows 1` PASS and full Classic 10/10 PASS through `target/debug/run-record` on SwiftShader (`work/runs/fc2dc40-53b92c902264f0c2/t289-classic-1.result`; the full run's record is the `t289-classic-full.result` under `work/runs/`); world_1 (FlareTP 0) row 1 reads 0 LSB, so a mission without `FlareTP` is unchanged. Boxes stay unticked: bda-spawn's sky cells still fail (16 cells, signs split) until the flare's radius is explained.

### Validation (2026-11-12, Opus re-architect) - local-flare change: PASS to commit; T-289 stays open (radius)

- **Citations re-read (REA, Ghidra 12.1.2).** `bin:0x5004e0`, `bin:0x5001a0`, `bin:0x4fe2b0` and the `FlareTP` grep match the attempt log; details are in T-302's Validation entry. The port follows them: local quad depth test off, half-size = remote half-size times the fade, same centre, colour, rotation and blend, drawn after the remote quad. The ray runs from the eye to `eye + direction * visibleDistance * 0.999`, matching `+0x270` from `AnimateSun`.
- **Gaps (record for the radius work; none blocks this commit).**
  - (a) `TestLOS`'s mask `DAT_008fda00` = `0x0100c80d` (bytes `0d c8 00 01`) also includes object types the port's `botzin_sim_cast_ray` does not cast against: players and items, if TGE's bit layout holds (`HYPOTHESIS`). The original also disables the control object's collision only in first person (`+0x58` behind `0x4c6130`).
  - (b) The local quad samples the remote map. That is exact on deadcolony (both bitmaps are `lightFalloffMono`), but the comment "the `LocalFlareBitmap`" overstates it.
  - (c) The fade's `elapsed` (`+0x264`) is set only by the remote draw. The port's per-frame `dt` is equivalent while both flares draw.
- **Tests.** `bun test` on sun-flare, effects and map-environment: 47 pass. eslint and prettier are clean on the four files and both task files. `tsc --noEmit` fails only at `e2e/inspector.ts:585`, which is in T-274's uncommitted lines, not this change. Job: `bz-t302v-checks`.
- **No-FlareTP maps unchanged.** With `flareThirdPerson` false, `localMesh` is undefined and no cast runs (test 1). The remote material is the same node graph, moved into `makeMaterial`. Classic row 1 (world_1, `fxSunLight`, `FlareTP 0`) reads 0 LSB against its golden, and row 2's audit (which includes `sunFlare`) passes. Re-run record: `work/runs/fc2dc40-7b7c5280c9a43c78/t289-classic-full.result`, 10/10, SwiftShader. bdd-flare and bdb-lightning are deadcolony (`FlareTP 1`), so they do not test this point; their 0 failing cells only show the change does no harm there.
- **Frames read.** `work/t-289/after/bda-spawn.png` and `heat-bda-spawn.png` against the original: the walls pass. The left sky is too bright and the cells around x 450 too dark, so the original's glow is broader and centred further right than the port's. This is the open radius question.

### Attempt 2 (2026-11-12, re-analyst) - radius explained; oracle not met (handoff ordered mid-run)

- **The radius is not a port bug: the original rendered 800 wide, the port frames 1024 wide.** `renderObject` `bin:0x5004e0` computes `size(+0x35c) * ((|sun - eye| / dglGetPixelScale) * 0.5)` (`bin:0x500788..0x5007a1`; the 0.5 is the double at `bin:0x71c730`). `dglGetPixelScale` `bin:0x463f70` returns the float at `bin:0x939750`, which `bin:0x463ee0` stores as `viewport width / 640.0` (double at `bin:0x7205a0` = 640). So it is stock (`dglMatrix.cc:120`, `fxSunLight.cc:1828`), and `sun-flare.ts` already follows it. The original ran the game at 800x600 upscaled to the screen (`work/t-229/provenance.md`: `prefs.cs` 800x600), so its pixelScale is 1.25 and the port's capture at 1024 uses 1.6: ratio 1.28. Measured: with the port's centre (-17,-41) the original's sky glow fits one linear cone `A (1 - r/R)` at rms 0.61 with `R = 679` px (A 86); the port's fits `R = 533` (A 161): 1.274, equal to 1.28. On-screen radius is `size * 160` px at any width with a 90 degree field (test), a larger share of an 800 frame. Distance term `|sun - eye|` is the same in both flares (`bin:0x500726..0x500777`); local and remote share the radius formula, the local one times the fade `+0x26c` (at most 1).
- **Amplitude is the open part.** At 800 wide the port draws two flares (local + remote) of the larger radius: the 800x600 capture upscaled to 1024 (`work/t-289/after800/bda-spawn.up.png`, `score/bda-spawn.after800.txt`) fails 41 cells, all port too bright (+13..+52). The original's fit has the amplitude of one flare (A 86 against the port's single 80), so in the original capture the local flare most probably did not draw (`HYPOTHESIS`: its `TestLOS` `bin:0x5001a0` returned false or its fade was 0; the port's cast says clear). A clock scan to separate the two models at 800 failed (the readback has padded rows; scan rows came back null), so it is not shown.
- **Validator's notes.** `TestLOS` mask `0x0100c80d` = bits 0 static, 2 terrain, 3 interior, 11 ShapeBase, 14 Player, 15 Item, 24 StaticTS = stock `losMask` (`fxSunLight.cc:1953-1958`), so players and items do block, and the original disables the control object's collision only in first person; the port's cast covers terrain and statics only (gap, bots rarely in the way). The eye is `getControlCameraTransform` (the chase camera), matching the port. Local texture: `+0x25c` for local, `+0x260` for remote (`bin:0x5008b6..0x5008be`); the port samples the remote map for both, equal here (both `lightFalloffMono`), a gap for another mission.
- **Changed.** `apps/game/src/renderer/sun-flare.ts`: comment only (the width rule and the 800 vs 1024 evidence). `sun-flare.test.ts`: 2 tests (named inputs: 799.2 world units, widths 640/800/1024, size 2: half-size `799.2 / 1.25` against `/ 1.6`, ratio 1.28; 320 px on axis at every width). `bun test` 7 pass, eslint and prettier clean. Scratch in `work/t-289/` only: `capture800.ts`, `run800.sh`, `upscale.py`, `score.sh`, `scan800.ts`, `runscan800.sh`.
- **Run records** (SwiftShader, `target/debug/run-record`): `work/runs/5d0a2d2-*/t289-cap800-bda.result` (800 capture, exit 0; after1 earlier attempts exited 1 from a page reload and a sync-capture error and are invalid), `work/runs/072922d-*/t289-scan800-bda.result` (the last scan: exit 0 but its data are null, so no evidence). Not run (handoff order): world_1 row 1, a second fxSunLight map, full Classic; nothing in the renderer behaviour changed this attempt, so the attempt-1 Classic records stand.
- **Left.** (1) Decide whether the original's local flare drew at `bda-spawn`: read `+0x26c` and `TestLOS` at the original's draw (needs one Proton launch, ask the owner), or fix the scan's padded-row stride (`f.pixels.length / f.height / 4` came back wrong at 800) and compare one-flare against two-flare means. (2) Score at 800 wide with the right flare count; the 1024 capture can never match the radius. (3) Rocks-terrain bars (T-288). Boxes unticked: oracle not met.

### 2026-11-12 orchestrator: open question on the committed local flare

Attempt 2 shows the original was captured 800 wide (`work/t-229/provenance.md`) and the port 1024; the flare's size
scales with the width (`dglGetPixelScale` `bin:0x463f70`, width/640), ratio 1.28 against a measured 1.274. At a matched
800 width the port with both flares is too bright (41 cells, +13..+52), and the original's glow has one flare's amplitude.
So `5d0a2d2` (local flare drawn when `FlareTP`) and T-302's closure may be one error compensating another (two flares at
1024 looking like one at 800). Next: a Proton read of the local flare's fade (`+0x26c`) and line of sight at
`bda-spawn`, then score at 800 wide with the right flare count. If the local flare does not draw there, revert or gate
`5d0a2d2`'s draw and reopen T-302. Also check every capture's width against the original's (800) before trusting cell
scores of size-dependent effects. Attempt 2's test and comment edits (`sun-flare.ts`, `sun-flare.test.ts`) are
uncommitted and unvalidated.

### 2026-11-14 orchestrator: attempt 2's test committed; T-306 filed

Attempt 2's `sun-flare.ts` comment and `sun-flare.test.ts` tests landed as `de63bdc` on 2026-11-14 with no Validation
entry; the committed part goes to this session's validator batch. Every T-229 map frame is the game's 800x600 render
upscaled to a 1024x768 screen (`work/t-229/provenance.md:12`), while the map scores used 1024-wide port frames: T-306
moves every map capture to 800x600. This task's next step is unchanged (Proton read of `+0x26c` and `TestLOS` at
`bda-spawn`, then score at 800 with the right flare count) and its score waits on T-306.
