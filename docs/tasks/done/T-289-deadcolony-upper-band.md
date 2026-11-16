# T-289: deadcolony's upper sky band at rocks-terrain and bda-spawn

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `bda-spawn`, captured by `apps/game/e2e/map-capture.ts` with the flare clock posed to the Proton
  read (18.370 s, `work/t-289/proton/run/sun.json` `+0x36c`), scores 0 failing cells (cell 50, bound 13, masks
  `work/t-238/masks/bda-spawn.json`) against `work/t-289/proton/frames/bda-spawn.png`, through `run-record` with a
  first-line summary, and `flare.rs`'s parity test `deadcolony_colour_matches_the_original_read` passes.
  (Oracle changed 2026-11-16 by the orchestrator, with the attempt-3 validator's agreement (its approach item 3) and on
  the re-architect's proposal below. Reasons: the Proton frame is the only original frame of this spot with a known
  flare phase, taken at the same stop as the read; T-229's phase is unread and its glow implies a value below the keys'
  minimum; the "-13" sign was stale. `rocks-terrain` left this oracle: its band is the `chunkobars.dts` scaffold, owned
  by T-301. Was: "the upper band of `rocks-terrain` (+14..+21) and the upper sky of `bda-spawn` (-13) are traced to
  sky, fog volume or terrain haze in the original's cited code and data, fixed with a test, and those cells pass the
  cell rule.")
- **Attempts:** 1/3 (reset 2026-11-16 by re-architect: new scope and oracle proposed below; was 3/3)
- **Depends on:** T-238, T-299 (`map-capture.ts`)

## Objective

deadcolony's upper sky band at rocks-terrain and bda-spawn, ported from the original's code and data.

## Done when

- [x] Cause cited from the original's code or data (flare phase, re-architect entry; Proton read)
- [x] Port and test (`ghost_colour` parity test, `map-capture` calibration test)
- [x] Oracle passes (`work/runs/f933da8-47a835b64c192f7f/t289-bda-posed.result`)

## Notes / evidence

- Filed by the T-223 orchestrator, 2026-11-12. Source: T-238 attempt 1 follow-up (2).

## Questions

- **2026-11-16 owner (review-board `work/review-2026-11-16-owner/` (real-GPU 800x600 frames, T-311 records)):** "bda-spawn: there's a flare that doesn't exist on the original, but I'm not sure if it's related to something that's on a different timer or really a leak". The Proton read must separate the two: local flare not drawn (fade `+0x26c`, `TestLOS`) against a flare clock or phase difference (T-259).
- **2026-11-16 owner:** one Proton launch of the original is approved (muted, under `flock work/.proton.lock`, copies
  under `work/`) to read the local flare's fade `+0x26c` and `TestLOS` at `bda-spawn`.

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

### Validation (2026-11-14, Opus re-architect) - PASS for commit `de63bdc`; T-289 stays open

- **Citations.** objdump on `work/bin/botzin.patch.exe`. `0x463f70` = `fld [0x939750]; ret` (`dglGetPixelScale`, reached through the thunk `0x40c13a` called at `0x500788`). `dglSetViewport` `0x463e80` stores `extent.x` at `0x939780`; `0x463ed2..0x463ee0` divides it by the double at `0x7205a0` (640.0) and stores the result at `0x939750`. `0x463ee0` is that store instruction, not a function entry: the citation is right, but name `0x463e80` as the function. `0x500726..0x500777`: `|sun - eye|` (sqrt `0x6a5a10`). `0x500788..0x5007a1`: `distance / pixelScale * [0x71c730] (0.5) * [+0x35c]` (size). All match.
- **Oracle.** Not met and not claimed. `bun test src/renderer/sun-flare.test.ts` passes (12 with shape-light, 2026-11-14, HEAD `013147d`). No suite record applies.
- **Frames.** None compared: the commit changes no drawing.
- **Diff.** A comment plus two tests with named inputs (799.2, widths 640/800/1024, size 2). No per-map constant. The second test checks only the formula, not the render; that is fine for a unit test.
- **Open question (5d0a2d2, evidence only).** Plausible, yes. At a matched radius the original's glow has one flare's amplitude (A 86 against the port's 80 per flare), and the port at 800 with both flares fails 41 cells, all too bright. Local and remote share the radius and colour, so the frame cannot show which flare the original lacked. One port gap fits a local flare that never drew. `TestLOS`'s control-object gate `0x5001f5` (`0x15000` = Camera, Player, Vehicle) is stock and passes for `$P`. Its mask `0x0100c80d` covers ShapeBase, Player and Item, and it keeps the control object's collision in third person. The port's cast (`statics_world.rs:372`) covers only terrain, statics and interiors. That is a candidate, not a finding: at bda-spawn the sun is off the top-left corner, away from the bot. Do not revert `5d0a2d2` on this alone. The deciding read is still `+0x26c` (local fade) at bda-spawn, scored at 800 (T-306).
- **Verdict.** PASS: the committed part is correct, cited and generic; it stays in the tree.

### Attempt 3 (2026-11-16, re-analyst) - verdict read from the original; step 4 blocked by the capture harness

- **One Proton launch** (`work/t-289/provenance.md`, driver `work/t-289/run.py`, `launch.sh`; 09:56-09:59, muted, `flock work/.proton.lock`, copies under `work/t-289/`). Read at `bda-spawn` (`work/t-289/proton/run/sun.json`, `run/run.txt`): `fxSunLight` at `0x566d040`, `FlareTP` (`+0x291`) 1, `FadeTime` (`+0x2ac`) 1.0, size 2, `TestLOS` (`bin:0x5007d0` after the call at `0x5007cb`, `al`) **1**, local fade `+0x26c` **1.0000** (also 1.0 at `bdd-flare`), `renderObject` first hit sortType 6 (remote, as expected).
- **Verdict: cause (b).** The original's local flare is drawn at `bda-spawn` at full strength (line of sight clear, fade 1), so the port drawing it is correct and `5d0a2d2` is **kept** (no gate, no revert; T-302 stays closed, note in its Questions). The owner's extra flare is therefore a flare clock or phase difference, not a leak: values read (colour elapsed 8.37 s, brightness elapsed 18.37 s, colour `.285 .252 .215`, brightness `.8108`) are filed in T-259's Attempt log. Caveat: the launch's `bda-spawn` is at sim 102.86 s, T-229's frame at 105.68 s; the flare clock runs from the first render, so the original frame's phase is not the one read (`HYPOTHESIS`).
- **Step 4 not done (harness failure, not edited).** `bun run e2e/map-capture.ts run|capture deadcolony --shot bda-spawn` failed four times at the browser's first `agent-browser set ...` call: `Failed to read: Resource temporarily unavailable (os error 11)` (`map-capture.ts:485`, `browser.ts:172`), with T-284 and T-299 browser jobs running beside it. Records `work/runs/1b4234c-8b6a3cf930adfcd8/t289-bda-800.{log,result}` (exit 1, no summary line: invalid). No frame saved under `work/t-289/map800/` (only an empty `capture.bda-spawn.json`). Not edited: `map-capture.ts` is T-299's.
- **Code:** none (`sun-flare.ts` and its test unchanged: the verdict needs no change). Oracle not met (the band is not scored); boxes unticked. Next worker: rerun the same command when no other browser job is running, then compare the port's flare clock at `bda-spawn` with T-259's values (and capture the original's frame and flare read in one launch if a matching phase is needed).

### Attempt 3, step 4 retry (2026-11-16, orchestrator-ordered, no Attempts bump) - os error 11 again with the display free

- No `bz-*` job other than this run existed at start. `map-capture.ts` carries T-299's uncommitted 1 s pose settle before each frame (sceneTime and wind applied after it); recorded as ordered. One run via run-record: `work/runs/1b4234c-0f9aa664a9c3d8d2/t289-bda-800.{log,result}` (exit 1, 15:07:01-15:08:18Z, no summary line, invalid). Log tail:
  `error: agent-browser set: Failed to read: Resource temporarily unavailable (os error 11) (the command reached the daemon but no response came back; it may or may not have run, so it was not retried)` at `apps/game/e2e/browser.ts:172`, called from `map-capture.ts:490`.
- Same failure as the four earlier runs, so it is not contention with T-284 or T-299. Stopped as ordered (one retry only). No frames under `work/t-289/map800/`; Done-when stays unticked; the oracle (cells scored) is not met. `HYPOTHESIS`: the agent-browser daemon (0.41.0) times out reading the reply of `set viewport` while the headed Chrome starts; not investigated (harness is out of scope).

### Attempt 3, step 4 (2026-11-16, orchestrator-ordered, no Attempts bump) - scored at 800x600 on SwiftShader; 30 cells fail, all port too bright

- **Adapter: SwiftShader, by owner decision (2026-11-16)**: the host has no monitor connected (every DRM connector `disconnected`), so headed Chrome on Wayland never paints and agent-browser fails with os error 11 (the five failed runs above, `work/runs/1b4234c-{8b6a3cf930adfcd8,0f9aa664a9c3d8d2}/t289-bda-800*.log`). The run used `--swiftshader` (`ADAPTER [swiftshader] ... google/swiftshader`), AGENTS.md "If the real-GPU route fails". Goldens: the original's frame is an X-screen grab, not an adapter golden; the port side is SwiftShader here and the earlier map scores were on the real GPU, so differences of a few levels from the adapter are possible (not measured).
- **Command and record:** `target/debug/run-record run --suite t289-bda-800-swiftshader --adapter swiftshader -- bun run --cwd apps/game e2e/map-capture.ts run deadcolony --shot bda-spawn --swiftshader --out work/t-289/map800` -> `work/runs/1b4234c-8e2efe5f6de17832/t289-bda-800-swiftshader.{log,result}` (exit 1 = FAIL cells, status exited, 26 s). `map-capture.ts` carried T-299's uncommitted 1 s pose settle before the frame (sceneTime and wind applied after it, as ordered); the POSE line shows the bot posed (`bodyPosition .727`).
- **Flare count:** both flares drawn (remote and local; `FlareTP 1` mission, `5d0a2d2`), which the original read confirms is right (`TestLOS` 1, fade 1.0 at `bda-spawn`). Render 800x600, scaled with `resize` to the 1024x768 frame `work/t-289/map800/bda-spawn.png` (render `bda-spawn.800.png`; score `score/bda-spawn.txt`, heat `score/bda-spawn-heat.png`; other shots have no capture in this run).
- **Result:** `FAIL frame-compare cells: 30 failing of 186 compared (bound 13, cell 50 px)`. Every failing cell is in the upper-left sky and is port **too bright**: delta luma +36.6 at the cell next to the sun (cell 25, x 200 y 50) falling to +14 at x 450, and +24 at y 250 (cells 25-30, 46-51, 67-71, 88-92, 109-110...). Smooth, one-signed, falling away from the sun: a flare amplitude difference, not a shape (radius) difference. Before (1024-wide render, two flares, attempt 2): 41 cells, +13..+52; before the local flare: 88 cells.
- **Reading:** with the radius fixed (800 wide) and both flares confirmed drawn by the original, what is left is the flare's colour or brightness at the original frame's capture instant, i.e. the phase (T-259): the original's flare read in this launch is colour `.285 .252 .215`, brightness `.811` at the instant of the frame this launch took, but the scored frame is T-229's (different launch and phase, unread). `HYPOTHESIS`: the original frame's phase has a smaller `colour * brightness` than the port's capture clock. Next: set the port's flare clock from the read (colour elapsed 8.37 s, brightness elapsed 18.37 s) and score against this launch's own frame `work/t-289/proton/frames/bda-spawn.png` (same phase), which tests it without a guess.
- **Oracle not met**; Done-when stays unticked. Attempts remains 3/3 (the two step-4 entries do not count).

### Validation (2026-11-16, Opus re-architect) - FAIL (oracle unmet at 3/3; the Proton read and the docs edits are sound)

- **Citations.** objdump on `work/bin/botzin.patch.exe`: `0x5007cb call 0x409ead`, a thunk `jmp 0x5001a0` (`TestLOS`); `0x5007d0 test al,al; je 0x500814`, then `fcoms 0x26c(%ebp)`, `flds 0x264`, `fdivs 0x2ac`, `fadds 0x26c`: the fade step as cited. `work/t-289/proton/run/gdb.log`: breakpoint 6 at `0x5007d0` hit once after the `bda-spawn` placement, `@@LOS 5007d0 1 566d040` (`al` 1, `ebp` = this). The `x/96wx 0x566d280` dumps before and after decode as claimed for this = `0x566d040`: `+0x26c` = `0x3f800000` (1.0) in both, `+0x264` .028, `+0x291` byte 1, `+0x2a8` 2.0, `+0x2ac` 1.0, `+0x344..0x34c` .2854 .2523 .2150, `+0x354` .8108, `+0x35c` 2.0, `+0x368` 8.37, `+0x36c` 18.37. The placement ran 5 s before the stop with `FadeTime` 1 s, so the fade of 1.0 is the `bda-spawn` value, not a carry-over from `bdd-flare`. Sim times: `work/t-289/proton/run/console.log:311` `sim=102858`, `work/t-229/deadcolony/run/console.log:328` `sim=105676`. `deadcolony.mis:315,335-338,350,355-356` match. The field names `+0x368` colour elapsed and `+0x36c` brightness elapsed follow the stock member order and are not traced to an instruction in `AnimateSun` `bin:0x4fe2b0`, so they are `HYPOTHESIS` until T-259 decodes that function. `SingleColourKeys = "0"` (`deadcolony.mis:334`) already explains why R and G give different key fractions (per-channel keys).
- **Proton launch.** One launch (`launch.log`, 09:56-09:59), `flock -w 600 work/.proton.lock`, `mute_loop` on botzin/wine sink inputs only, copies under `work/t-289/`. Every write is listed in `provenance.md`: int3 breakpoints, all deleted; console return-buffer bytes; `Con::evaluate` calls of `t229b.txt` / `t229Place`. The frame `proton/frames/bda-spawn.png` is grabbed while the game is stopped at the PlayGui render breakpoint, before `read_sun` (`run.py:303-306`), so frame and read are the same instant. This is the first original frame of this spot with a known flare phase.
- **Question 1.** Sound and complete. It shows the local flare draws at full strength at `bda-spawn` (`TestLOS` 1, fade 1.0). Keeping `5d0a2d2` is correct, and T-302's Questions note is right. The 2026-11-12 orchestrator hypothesis (two flares at 1024 compensating one at 800) is refuted.
- **Question 2.** The T-259 table is cited and decodes from the dumps. The caveat (sim 102.86 s against 105.68 s, clock start not tied to sim) is stated and labelled `HYPOTHESIS`. Nits: "This launch's T-229 launch" should read "T-229's launch". The extrapolation `elapsed = (sim - 94.49) mod 10` holds only for this launch and should say so. The field-offset names need the `HYPOTHESIS` above.
- **Oracle.** `work/runs/1b4234c-8e2efe5f6de17832/t289-bda-800-swiftshader.result`: `summary:` is empty, so as a run record it is **invalid** (no summary line; `map-capture.ts` prints `SCORE ...`, not a first-line verdict). Its key is also stale for today's tree. Its log (`ADAPTER [swiftshader]`, `SCORE deadcolony/bda-spawn: FAIL ... compared 186 failing 30`) and `map800/score/bda-spawn.txt` agree with the attempt log. My own scoring used the `work/t-238/masks/bda-spawn.json` masks, frame-compare `cells` only, no browser. The two originals scored against each other (Proton launch vs T-229) give `FAIL 5 failing`, +13..+15 luma at cells 25, 26, 46, 47, 67: phase alone moves the original's glow by about the bound. The port scored against the Proton launch's own frame gives `FAIL 15 failing`, +12.6..+21.1, all upper-left sky. The oracle is unmet.
- **Frames.** Viewed `work/t-229/deadcolony/frames/bda-spawn.png`, `work/t-289/proton/frames/bda-spawn.png`, `work/t-289/map800/bda-spawn.png` and `map800/score/bda-spawn-heat.png`. Same camera, same bot, same walls and rock. Only the upper-left sky differs (red on the heat map), and the port is visibly brighter there. Means over 20x20 blocks: at (700,200), away from the glow, the three frames agree to 1 level (110-111 / 90-91). The port's glow above the fog colour is 1.28-1.33 times the Proton frame's at five points from (225,75) to (25,325), in every channel. A constant gain with no shape or radius change fits a colour × brightness (phase or key mapping) difference. It does not fit a SwiftShader blend or gamma nonlinearity, which would change the ratio with base level. SwiftShader is therefore not a plausible main cause, though a few levels from the adapter cannot be ruled out until a real-GPU run. Caution: under the same linear model, T-229's frame implies a red colour × brightness of about .18, below the keys' minimum .25 × .8 = .2, so T-229's frame may be unreachable at any phase. Score against the Proton launch's frame.
- **Diff.** No code. The docs edits follow the evidence rules. The Attempts bump to 3/3 is right; the step-4 entries do not count. The port capture (`capture.bda-spawn.json`) does not record the port's flare colour, brightness or clock, so the port's phase in the scored frame is unknown. This is a gap for the next attempt.
- **Verdict.** FAIL: oracle unmet at 3/3; move to `docs/tasks/blocked/`. Attempts 1-3 tried: the sky/clouds/fog source (ruled out, the sky there is the fog colour plus the flare); the local flare port (`5d0a2d2`, confirmed by the Proton read); the width/radius (`dglGetPixelScale` width/640, scored at 800); and the flare-count read (both flares draw). The remainder is a pure amplitude gain of about 1.3 against the same-instant original frame. Recommended new approach, in this order:
  - (1) Decode `AnimateSun` `bin:0x4fe2b0` / `GetLerpKey`: per-channel keys, since `SingleColourKeys 0`, and the elapsed-to-colour/brightness mapping with the field offsets traced. The strong oracle is a parity test in `flare.rs`: elapsed 2.576/12.576 gives `.3417 .3128 .2522`, `.8323`, and 8.37/18.37 gives `.2854 .2523 .2150`, `.8108`.
  - (2) Have `map-capture` pose the port's flare clock (a calibrated input, like the whale clock) to the read elapsed values, and log the port's flare colour and brightness in the capture JSON.
  - (3) Change the reference frame for `bda-spawn` from T-229's to `work/t-289/proton/frames/bda-spawn.png`. This is an oracle change: the evidence moved because T-229's phase is unread. The orchestrator makes it, with owner or validator agreement. Fix the stale "-13": the sign is now +.
  - (4) Split `rocks-terrain` out of this oracle: attempt 1 traced it to `chunkobars.dts`, which is T-288's.
  - (5) Rerun on the real GPU when a monitor is back, and record the run through `run-record` with a first-line summary.

### 2026-11-16 orchestrator: blocked at 3/3

Attempt 3's validator: FAIL (oracle unmet), the Proton read sound. Tried: sky, clouds and fog ruled out; the local flare
ported (`5d0a2d2`, kept: the original draws it at `bda-spawn`, `TestLOS` 1, fade 1.0); the flare radius fixed by
scoring at 800 wide. Left: a steady 1.28-1.33 gain of the port's flare glow over the original's in every channel
(SwiftShader, owner decision: the PC had no monitor). Next: re-architect, with the validator's approach above.

### 2026-11-16 re-architect (Opus): the 1.3 gain is the flare phase; posed, `bda-spawn` scores 0 failing against the Proton frame

- **What the attempts missed.** The port's flare clock at capture was never posed or logged: `map-capture.ts` sets
  `sceneTime` only for maps with `sceneT0` (world_3), so deadcolony's flare ran on the free capture clock, a phase unrelated to
  either original frame. Nothing in the draw path is a gain.
- **`AnimateSun` decoded** (objdump, `work/bin/botzin.patch.exe`; detail in T-259's entry of today): colour clock `+0x368`
  (`0x4fe2d1`), times scale `+0x380` (`0x4fe31b`), `GetLerpKey` thunk `0x401ae1` per channel with min/max `+0x2c4`/`+0x2d4`,
  store `+0x344` (`0x4fe427`); brightness clock `+0x36c` and scale `+0x384` (`0x4fe5e1..0x4fe640`), store `+0x354` (`0x4fe72b`);
  colour times brightness in place (`0x4fe745..0x4fe779`, stock `fxSunLight.cc:1107`). `renderObject` hands `+0x344..+0x34c` to
  the GL colour call unchanged (`0x5008eb..0x50090b`). Same as the port (`flare.rs`, `sun-flare.ts`: mode 2 adds
  `texel * colour` to the encoded frame). Texture: the port loads `lightFalloffMono.webp`, whose texels equal the PNG's raw bytes
  (the PNG's `gAMA 0.5556` is ignored by stock `bitmapPng.cc`, and the webp carries none), so no texel gamma either.
- **One fix in `flare.rs`.** The client's colours are the ghost's bytes: `Stream::write(ColorF)` sends `U8(c * 255 + .5)`
  (`nStream.cc:139`, `color.h:467`), and the read shows it (`MinColour` red `+0x2c4` = `0x3e808081` = 64/255, `Colour` green
  `+0x298` = 229/255). `ghost_colour` applies it in `Flare::new` (the product kept wide: in single precision 0.9 rounds to 230,
  the read is 229; `HYPOTHESIS` that the reason is x87 precision). Every other mission's colours are 0 or 1, unchanged. Parity
  test `deadcolony_colour_matches_the_original_read`: one clock of 12.576 s and 18.370 s gives both reads' colour and
  brightness to 1e-5 (without the rounding red misses by 7e-4). `cargo test -p botzin-movie flare` 4 pass, clippy clean.
- **The gain is phase, shown two ways.**
  - Per channel, the attempt-3 port frame (`work/t-289/map800/bda-spawn.png`) over the Proton frame, above the fog colour, in clean
    sky (`work/t-289/rearch/ratio.py`): R 1.34, G 1.40, B 1.31. A constant gain would be equal in all three channels. One key
    fraction .538 and brightness .918 fit G and B and predict R to 0.1%, which is the stock mapping at a different clock (about
    7.3 s or 52.7 s against the original's 18.37 s).
  - Posed. A scratch copy of the harness (`work/t-289/rearch/map-capture-posed.ts`, generated from `map-capture.ts` with T-299's
    uncommitted settle included; the only changes are deadcolony `sceneT0 87.306051`, so `sceneTime` = 105.676 - 87.306 = 18.370 s,
    plus a log of `sceneObjects().effects`). The port logged flare colour `.2846 .2520 .2150` (the dist WASM predates
    `ghost_colour`: red .2846, against .2854 read), local scale 1, half-size 639.36. Glow ratio against the Proton frame is
    0.98-1.02 in every channel. Record `work/runs/a05eb5a-d6d2bb820f87f763/t289-rearch-posed-bda.result`, SwiftShader, exit 0.
    Score, same masks as the validator (`work/t-238/masks/bda-spawn.json`): **`PASS frame-compare cells: 0 failing` of 186**,
    record `work/runs/a05eb5a-3c58d14dd6de971f/t289-rearch-posed-bda-score.result`. Frames viewed: port, original and heat
    (`work/t-289/rearch/posed/score/bda-spawn-heat.png`, all green).
- **Rejected:** a constant gain in the blend or intensity path (the binary passes the colour straight through, and the ratios
  are unequal per channel, as above); texture gamma (raw bytes on both sides); SwiftShader nonlinearity (the posed ratio is
  1.00 ± 0.02 on the same adapter); scoring against T-229's frame (its phase is unread, and its glow implies red
  `colour * brightness` of about .18, below the keys' minimum .25 x .8 = .20).

## Approach (re-architect, 2026-11-16) - smaller scope, stronger oracle

**Oracle proposal (orchestrator to record, with owner or validator agreement):**

> PASS when `bda-spawn`, captured by `apps/game/e2e/map-capture.ts` with the flare clock posed to the Proton read
> (18.370 s, `work/t-289/proton/run/sun.json` `+0x36c`), scores 0 failing cells (cell 50, bound 13, masks
> `work/t-238/masks/bda-spawn.json`) against `work/t-289/proton/frames/bda-spawn.png`, through `run-record` with a first-line
> summary, and `flare.rs`'s parity test `deadcolony_colour_matches_the_original_read` passes.

Reasons: (1) the reference frame becomes the only original frame with a known flare phase (frame and read taken at the
same stop, `run.py:303-306`); T-229's phase is unread. (2) The stale "upper sky of `bda-spawn` (-13)" goes: the sign is
+, and the cause is now known (phase), not sky, fog or haze. (3) `rocks-terrain` leaves this oracle for its own task: attempt
1 traced its band to the `chunkobars.dts` statics (`deadcolony.mis:405-428`), a shape-lighting question (T-288's area), not
the sky.

**Steps (one worker, after T-299 lands `map-capture.ts`):**

1. `map-capture.ts`: a per-shot flare clock calibration, not the map's `sceneT0` (which would move other clocks for the other
   deadcolony shots). Suggested: `calibration.sceneSeconds?: Record<string, number>` with deadcolony `{ 'bda-spawn': 18.369949 }`,
   applied where `sceneT0` is (`window.botzin.match.sceneTime(seconds)`), and the shot's `sceneObjects().effects.flare` written
   into `capture.<shot>.json`. Per-shot reference frames: `bda-spawn` reads `work/t-289/proton/frames/bda-spawn.png`
   (a `reference?: Record<string, string>` beside `settleMs`). The summary line must come first in the output, or pass
   `run-record --summary`.
2. Rebuild `packages/movie/dist` (the `ghost_colour` change) under `flock -x work/.tree.lock`, then run the oracle through
   `run-record` (adapter: real GPU when a monitor is back, else SwiftShader by the owner's decision; say which).
3. Check that world_1 Classic row 1 still reads 0 LSB (its colours are 0/1, so `ghost_colour` changes nothing; this confirms it).
4. File `rocks-terrain`'s `chunkobars.dts` band as its own task (or a line in T-288) with attempt 1's evidence.

The scratch run above already passes this oracle's frame part with today's tree, so the remaining work is the harness change,
the WASM rebuild and the record. Attempts reset to 0/3 under the new oracle.

### Attempt 1 under the 2026-11-16 oracle (re-analyst, SwiftShader by owner decision) - PASS

- `map-capture.ts`: `calibration.sceneSeconds` (deadcolony `bda-spawn` 18.369949, `sun.json` `+0x36c`), applied after the frame age and settle with `sceneTime`; `MapSpec.reference` (`bda-spawn` -> `work/t-289/proton/frames/bda-spawn.png`, used by `score` via `referenceOf`; `control` still uses the T-229 frames); the shot's `sceneObjects().effects` is logged as `flare` in `capture.<shot>.json`. Test: `bun test e2e/map-capture.test.ts` 12 pass.
- Movie: `cargo test -p botzin-movie flare` 4 pass (`deadcolony_colour_matches_the_original_read` included); dist rebuilt under `flock -x work/.tree.lock` (`pnpm --filter @botzin/movie build`, sha256 938479...f87).
- Oracle: `target/debug/run-record run --suite t289-bda-posed --adapter swiftshader -- bun run --cwd apps/game e2e/map-capture.ts run deadcolony --shot bda-spawn --swiftshader --out <abs>/work/t-289/posed` -> `work/runs/f933da8-47a835b64c192f7f/t289-bda-posed.result`, summary `PASS map-capture score deadcolony/bda-spawn: 1 frame(s), 0 failing cell(s)` (186 compared). Logged flare colour `.28538 .25234 .21502` against the read `.2854 .2523 .2150`. Use an absolute `--out` (a relative one lands under `apps/game/` because of `--cwd`).
- Classic row 1: `work/runs/f933da8-65216c37a2c42cc9/t289-classic-1.result`, 1/1 PASS (SwiftShader).
- Not done: step 4 (file `rocks-terrain`'s `chunkobars.dts` band, T-301 per the oracle note) is the orchestrator's; real-GPU rerun when a monitor is back.

### Validation (2026-11-16, Opus re-architect) - PASS (oracle of 2026-11-16, SwiftShader by owner decision)

- **Citations.** `ghost_colour` is the stock Torque conversion. In `vendor/Torque-Marble-Blast-Gold/engine/core/nStream.cc:139-142`, `Stream::write(const ColorF&)` converts to `ColorI` and writes bytes. `:155-160` reads them back. `core/color.h:467-470` has `U8(c * 255.0f + 0.5)`, and the reverse is `F32(byte) * (1.0f / 255.0f)`. `fxSunLight.cc:2016,2039-2040,2104,2127-2128` write and read `mFlareColour`/`mMinColour`/`mMaxColour` that way. Stock 1.4 writes floats, so the byte path belongs to the MBG-era base. The original confirms it: in `work/t-289/proton/run/gdb.log`'s dump of `this = 0x566d040`, `+0x2c4` = `0x3e808081` (64/255), `+0x298` = `0x3f65e5e7` (229/255), MaxColour `+0x2d4..` = 143, 138 and 102 /255, and MinColour green `+0x2c8` = `0x3e4cccce` (51 × f32(1/255), the f32 multiply the port does). The wide product, needed for 229 rather than 230, stays `HYPOTHESIS` (x87), as labelled; the read settles the value. The parity test uses the raw `+0x36c`, colour and brightness bits of **both** stops (`bdd-flare` `0x41493727`, `bda-spawn` `0x4192f5a8`) at 1e-5, plus the two byte cases. `cargo test -p botzin-movie flare`: 4 pass. The code is generic: `Flare::new` applies it to every mission. Of the six `fxSunLight` missions (deadcolony, iceland, Islands, world_1, world_3, world_4), only deadcolony has colours other than 0/1, where the conversion is the identity (0 → 0, 1 → 255/255).
- **Harness.** `calibration.sceneSeconds` is per-shot data (deadcolony `bda-spawn` 18.369949 = `+0x36c` `0x4192f5a8`). It is applied with `sceneTime` after the frame age and `settleMs` steps, and before the view and capture (`map-capture.ts` capture loop). `reference` is per-shot data read by `referenceOf`, with T-229's frame still the default. The capture JSON logs `sceneObjects().effects` as `flare`. The posed run logged colour `.28537938 .25233784 .21502154` against the read `.28537860 .25233695 .21502103`, so the rebuilt dist carries `ghost_colour`: the scratch run without it gave red .2846. Sun position 466.56/543.03/-278.82 matches the read's `+0x270` (axes swapped). No shot or map is special-cased in code. Minor, not blocking: a map with both `sceneT0` and a shot's `sceneSeconds` would let `sceneT0` win, so put the per-shot value last if that ever happens. The `map-capture.test.ts` addition asserts data only (weak, adequate for a calibration table). `docs/architecture/tooling.md` is updated.
- **Oracle.** `work/runs/f933da8-47a835b64c192f7f/t289-bda-posed.result` (`PASS map-capture score deadcolony/bda-spawn: 1 frame(s), 0 failing cell(s)`, exit 0). Its key had drifted by docs-only edits after the run; the code and dist mtimes predate it. I re-ran the same command through `run-record` on the current tree: `work/runs/f933da8-2d4de32548a0607f/t289-bda-posed.result`, the same first line, `ADAPTER [swiftshader]`, `compared 186 failing 0`. Classic row 1: `work/runs/f933da8-65216c37a2c42cc9/t289-classic-1.result`, `1/1 rows PASS` (world_1, colours 0/1). Both records are SwiftShader by owner decision; a real-GPU rerun is due when a monitor is back.
- **Frames.** Viewed `work/t-289/posed/score/bda-spawn-heat.png` (port | Proton original | heat). Same camera, bot pose, walls and rock. The upper-left glow now matches, and every unmasked cell is green. Masked differences (scoreboard, speed dial, the red local-player tag inside the bot mask, which is T-322's) are outside the oracle.
- **Diff.** None against invariants or owner rules. The calibration is an owner-accepted posing input and does not enter game code; the `flare.rs` change is cited and generic. `rocks-terrain` left this oracle for T-301 (orchestrator, recorded in the Oracle line).
- **Verdict.** PASS. T-289 may close.

### 2026-11-16 orchestrator: closed

Validator PASS on the 2026-11-16 oracle (SwiftShader, owner decision: no monitor). Owed: one real-GPU rerun of
`bda-spawn` when a monitor is attached (listed in the handoff). `bda-spawn` goes to the owner's second review pass.

### 2026-11-16 orchestrator: real-GPU rerun (monitor attached)

`bda-spawn` scores 0 of 186 failing on the real GPU (`nvidia/ampere`, HDMI monitor at 2560x1440), record
`work/runs/442e9f8-*/map-deadcolony-real.result`; `bdb-lightning` and `bdd-flare` 0, `rocks-terrain` 23 (T-301).
