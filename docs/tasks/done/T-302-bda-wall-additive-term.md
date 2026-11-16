# T-302: deadcolony's bda walls carry the original's additive term near the camera

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the source of an additive term on `bda.dif`'s walls at deadcolony `bda-spawn` (about +13 luma
  near the camera, fading with distance; the original's wall pixels regress on the port's with slope 0.94 to 1.00 and
  offsets +13.0, +12.2, +9.2, contrast unchanged) is found in the original's code (cited: candidates a second additive
  pass, the fog-coordinate texenv `bin:0x599660`, or a light added after the texture), ported with a unit test, and
  cells 126-131, 147-150 and 168-169 pass the cell rule with the bot masked; other interior frames not worse; Classic
  10/10.
- **Attempts:** 1/3
- **Depends on:** T-287

## Objective

Split out of T-287 (2026-11-12): the port's interior haze equals the original's, so the remaining wall gap is not haze.
It is additive, not a multiplicative lighting factor (T-287 attempt 2's "x2.2" reading was wrong; validator regression).

## Done when

- [x] Source cited (the local flare, T-289's port)
- [ ] Port and test
- [x] Wall cells pass (bda-spawn with the working tree's local flare; 16 failing cells left, all sky, T-289's)

## Notes / evidence

- T-287's debug hooks (`window.__interiorFog()`, `__interiorFogShow`, `?interiorhazeonly`, dev only) isolate the haze.
- The Proton read of `w`: `work/t-287/original/run/`.

## Questions

- **2026-11-16 (T-289 attempt 3):** no reopen needed. The original's local flare does draw at `bda-spawn`: `TestLOS` (`bin:0x5007d0`, `al`) read 1 and the fade `+0x26c` read 1.0 (`work/t-289/proton/run/sun.json`), so `5d0a2d2` stays; the wall term is the local flare as this task found. What remains is the flare clock (T-259) and scoring at 800 wide.

## Attempt log

### Attempt 1 (2026-11-12, Sonnet) - wall cells pass; the term is the local sun flare (T-289's code), no interior change

- **Interior passes read (REA/Ghidra, `work/bin/botzin.patch.exe`).** Fog-coordinate renderer `bin:0x599660`: unit 0 GL_REPLACE lightmap, unit 1 `bin:0x65c1d0` (modulate, RGB scale 2), colour (1,1,1,1), fog coordinate array (`0x8457`) only; no second additive pass, no environment pass (`DAT_0094960c` 0). Fog state `bin:0x597a30`: GL_FOG_COORDINATE source, linear 0..1, fog colour `+0x148..0x150`: the haze, about 0.01 on these walls (T-287). Dynamic lights `bin:0x58d660` -> `bin:0x59a240` (stock `renderLights`, enabled by `DAT_00901538` = 1) draw only registered point lights; deadcolony places none (`deadcolony.mis` has no light objects; only the item packs' `PulsingLight` radius 3 red, `item.cs:185,253,287`, and weapon lights, none live at spawn). So nothing in the interior passes adds a wall term.
- **The field is the flare.** Original minus port at bda-spawn (before the flare change, `work/t-287/frames2`): a smooth additive field, 6 over the left sky, +13..+17 over the left wall, peak 15 near (450,100), decreasing with distance: an additive glow, not interior lighting. The original is brighter by the amount a second flare adds (T-289 attempt 1: `FlareTP = 1`, local flare, sort type 5, no depth test, `fxSunLight::TestLOS` `bin:0x5001a0`, `bin:0x5004e0`); the local flare is not depth tested, so it adds over the wall as well as the sky.
- **Check.** The working tree already carries T-289's local flare (`sun-flare.ts`). Re-capture bda-spawn (`work/t-302/cap.sh`, SwiftShader, standard masks `work/t-238/masks/bda-spawn.json`): `work/runs/fc2dc40-120ca4deb4ba5737/t302-bda-spawn.{log,result}`: 16 failing cells (43 before), none of 126-131, 147-150, 168-169; the wall rows now read 0..+9 luma (`work/t-302/score/cells.txt`, heat). The 16 are sky cells 25-27, 30-31, 46-47, 51-52, 67-68, 72, 88, 92-93, 113: the flare's phase and size (T-289; left cells +11..+29 too bright, right cells -11..-17 too dark).
- **Other frames, port side** (`work/runs/fc2dc40-120ca4deb4ba5737/t302-others.{log,result}`, SwiftShader, `work/t-302/score.py`): pier 6, far PASS, dirigible 58, flare PASS, lightning 0, rocks-terrain 17: none worse.
- **No code written by me.** The port of the term is T-289's `sun-flare.ts` (outside my write paths); its test is T-289's. Classic not re-run (no code changed by this task).
- **Oracle:** the wall-cell condition passes on the working tree; the source is the local flare, not an interior term. The task closes only if T-289's flare change lands; if it is reverted the wall cells fail again.

### Validation (2026-11-12, Opus re-architect) - PASS, provided T-289's local-flare change lands in the same commit

- **Citations (REA, Ghidra 12.1.2, `work/bin/botzin.patch.exe`).** `bin:0x5004e0`: sort type 5 is the local flare. It skips the elapsed-time and `AnimateSun` block, takes its texture from `+0x25c`, calls `glDisable(0xb71 GL_DEPTH_TEST)` through `0x901f48` (the remote one calls `glEnable` through `0x901f90`), moves `+0x26c` by `+0x264 / +0x2ac` according to `TestLOS`, and computes `radius *= +0x26c`. Blend mode 2 is `GL_ONE, GL_ONE`. `bin:0x5001a0` reads `+0x291` in `isFirstPerson() || FlareTP` and returns "no hit" for the eye-to-`+0x270` ray. `bin:0x4fe2b0`: with `AnimSize` 0, `+0x35c = +0x2a8` (`FlareSize 2`). `FlareTP = "1"` appears only in `deadcolony.mis:315`; iceland, world_1, world_3, world_4 and Islands set 0. All confirmed.
- **Wall cells (frames read: `work/t-302/frames/bda-spawn.png`, `work/t-289/after/bda-spawn.png`, original `work/t-229/deadcolony/frames/bda-spawn.png`, both heat maps).** With the standard masks, cells 126-131, 147-150 and 168-169 pass in both captures. Before the change they failed at -12..-15 luma (`work/t-238/score/bda-spawn.txt`). The 16 cells still failing are all sky (x 200-500, y 50-300), split +29/-14, and belong to T-289's radius. Record `work/runs/fc2dc40-120ca4deb4ba5737/t302-bda-spawn.result` (SwiftShader). Its key is now stale, but the frames and score agree with the T-289 real-GPU capture taken separately.
- **Other frames.** metalworld_2 has no `fxSunLight`, so the change cannot reach it. The deadcolony frames bdd-flare and bdb-lightning stay at 0 failing cells.
- **Classic 10/10, re-run** on the current tree: `work/runs/fc2dc40-7b7c5280c9a43c78/t289-classic-full.result` (SwiftShader). The older `fc2dc40-53b92c902264f0c2` record no longer matches the key because both task files were edited during and after that run.
- Closes when T-289's `sun-flare.ts`, `sun-flare.test.ts`, `match-scene-objects.ts` and the `lineOfSight` lines in `match-engine.ts` are committed. Do not commit T-274's `projectedShadows.update` lines with them.

### 2026-11-12 orchestrator: closed

Opus validator PASS (entry above): the wall term is T-289's local flare, committed with this task. Moved to `done/`.

### 2026-11-12 orchestrator: closure in doubt

T-289 attempt 2 found the captures compared a 1024-wide port against an 800-wide original; at a matched width the local
flare may be one flare too many. If T-289's Proton read shows the local flare does not draw at `bda-spawn`, reopen this
task (move it back to `open/`): the wall's additive term would then need another cause.
