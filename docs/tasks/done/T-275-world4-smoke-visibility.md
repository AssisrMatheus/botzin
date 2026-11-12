# T-275: world_4's smoke and fog show as in the original

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when world_4's `crater-rim` and `bridges-lava` frames show the smoke/fog the original shows (owner,
  2026-11-12: "I don't see smoke on the port on world 4 like I see the green smoke on world 5"; "world 4 is missing a fog
  or smoke"), with the cause found in the original's code and data (the `VolcanoSmoke`/`MagmaSmoke` datablocks, emission,
  lifetime, size, colour, additive blend on the 8-bit framebuffer, the emitter box after T-261, any fog), cited and ported
  with tests; the cells of both frames score by the cell rule and the owner approves them in review-board.
- **Attempts:** 2/3
- **Depends on:** T-261

## Objective

T-263 found the original's world_4 sky carries a flat additive 5:1:1 smoke layer the port lacks; T-261 made the volcano plume
draw but the cells stay (crater-rim 51, bridges-lava 50 failing).

## Done when

- [x] Cause cited (attempt 1: the capture wind differed; emitter rules match)
- [x] Port and test (no port change needed: the emitter matches the original; test added, `CAPTURE_WIND`)
- [x] Both frames score; owner approves (`crater-rim` approved 2026-11-12; `bridges-lava` split out by the owner: glow to T-279, lower-right effect to T-280)

## Notes / evidence

- `work/t-263/`, `work/t-261/`, `work/t-234/`; `tasks/done/T-263-*`, `tasks/done/T-261-*`.

- **Wind calibration (attempt 2).** `work/t-275/wind.json` holds every original frame's wind and the method; the arrow crops are in `work/t-275/hud/` and `work/t-275/arrows-compare.png` (original | port with the measured wind | port with the sim's random wind, all 16 frames). Port scenario wind per map (`?scenario={"wind":{"direction":[x,y],"speed":ST}}`): world_4 `[0.126,0.992]` x3 (22 KM/H), world_5 `[0.879,-0.477]` x5 (36), swamp `[-0.354,-0.935]` x6 (44), metalworld_2 `[-0.887,-0.461]` x6 (44). The four frames of each map give the same world direction within 1.2 to 2.5 degrees, though each is a separate camera, which is the check that the reading is right. The wind also scrolls the sky's cloud layers (`sky-cloud-rules.ts` `windDirection`, `setSpeed(windDir * cloudSpeed)`), so it matters beyond smoke (metalworld_2 dirigible-sky 95 -> 28).
- **Proposal (harness, not launched): log the wind in T-229's `run.py` script (`work/t-229/t229b.txt`).** `Sky.windVelocity` is a vector of length `ST` (`updateWind`, `script:base/server/game.cs:1483-1507`; `Sky.setWindVelocity`), so it gives speed and direction in one read. Change `t229Rec` to append `" wind=",Sky.windVelocity," noWind=",Sky.noWind," gameWind=",$Game::Wind` (and the same in `T229INIT`), and echo `Sky.windVelocity` again in `t229Place`, so a wind change between spots (`$Game::WindSchedule`, `$Game::WindMinChangeTime` minutes) would show. `cameras.json`'s `console` field then carries it and the port capture reads the scenario from it with no arrow measurement. Also record the match clock (`getSimTime()` is there already) so `fromTurn`-style wind history can be modelled. A launch needs the owner's go (INV-ORIGINALS-004, one Proton launch at a time).

## Questions

- **Owner, 2026-11-12 (review-board `work/review-t275/review-result.json`, wind-matched frames):** `crater-rim` approve ("Still a difference based on the smoke randomness, looks good and similar enough"); `bridges-lava` reject — the missing red glow (cells 161, 182) moves to T-279, the extra effect at cells 241-269 to T-280.

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12): the emitter model matches the original; the world_4 frames were compared under a different wind

- **Measured density.** At sample pixels of `crater-rim` (T-263's texel method, `work/t-263/texel.py`) the original and the port frame under the original's wind agree within a few levels: (250,150) orig 254,122,67 vs port 255,117,62; (300,300) 254,180,93 vs 255,185,98; (450,250) 254,123,51 vs 255,119,48; (30,330) 254,169,76 vs 255,169,76 (sky texel there 153,83,27 / 233,128,40 / 200,105,34 / 253,150,45). So alpha, size, colour, lifetime, period and the additive blend are not the gap (nothing in `world-emitter-data.ts`, `particles.rs` or the layer needs changing).
- **Cause.** The port frames of T-234/T-261 had the sim's random wind (`updateWind`, `script:base/server/game.cs:1483-1507`: `ST` 1..7, random direction): hud wind `(-0.40, 0.917) x 5` (`work/t-275/c1/capture.json`); the original's HUD reads 22 KM/H in both frames, `mCeil(ST * 3.6 * 2)` (`script:base/client/game.cs:52`), so `ST` 3, and its wind arrow points at the player camera's left in `crater-rim` and straight toward the camera in `bridges-lava` (`work/t-275/arrows.png`), about `(0, 1)`. Particles accelerate along the wind (`bin:0x5084ca`), so the plume of `volcano_smoke` (31 m ahead of the `crater-rim` eye) was blown off the frame in the port and stood in front of the camera in the original (the large pink/white excess of `work/t-263/diff-crater-rim.png`).
- **Evidence.** Port with `?scenario={"wind":{"direction":[0.2,1],"speed":3}}` (arrow matches the original's): `crater-rim` 53 -> 19 failing cells (`work/t-275/score/w1-crater-rim.txt`); direction `[0.45,1]` 37; `bridges-lava` direction `[0,1]` 50 -> 44 (`[0.2,1]` 54, `[0.45,1]` 65), arrow identical to the original's. World_4 cells still fail: the particle positions are random per run (the port's seed is fixed, the original's is not), e.g. the port's `bridges-lava` has a close puff at the lower right (MagmaSmoke_4 sprites crossing the terrain, same in all three winds since the generator is deterministic) that the original's frame lacks, and the original has diffuse smoke in the upper sky the port's seed does not put there. `HYPOTHESIS`: this is realisation variance (36 particles per node), not a rule; the cell rule at 50 px cannot pass a random cloud. Also `HYPOTHESIS`, not isolated: before `onGameRunning` (`game.cs:389`) the original's wind is the mission's `windVelocity` (-3.9351, 4.52935, 0), so shots taken seconds after the start hold particles emitted under it; the T-229 records give no wind or match-clock history to model it.
- **Change.** No renderer or Rust change. Added the test `world_4 smoke under the original capture wind (T-275)` in `apps/game/src/renderer/world-emitters.test.ts` (the volcano draws in view of the `crater-rim` eye in steady state under wind `(0, 3, 0)`); 10 tests pass, eslint and prettier clean. Scratch: `work/t-275/` (`capture.ts`, `run.sh`, `score.sh`, `probe.ts`, frames `c0 c1 w1 w2 w3 w4`).
- **Not done / for the owner.** The cell oracle is not met (crater-rim 19, bridges-lava 44 failing at best), and the owner review is open. Proposal: re-capture the original's world_4 with the wind logged (`echo(Sky.windVelocity)` in the run script) or compare statistically; a wind-matched port capture needs the recorded wind in `work/t-229`'s run. World_5 and swamp were not re-run (no render file touched).

### Attempt 2 (re-analyst, 2026-11-12): the capture wind is read from the original's HUD for all 16 frames; the port re-captured under it; world_4 crater-rim 51 -> 15, other frames mixed

- **Method (capture calibration only; no port source or constant changed).** Speed: the digits of each original frame (`mCeil(ST*3.6*2)`, `script:base/client/game.cs:52`; `ST` is an integer `getRandom(1,7)`, `game.cs:1483-1507`): world_4 22 (ST 3), world_5 36 (5), swamp 44 (6), metalworld_2 44 (6). Direction: the port draws `windarrow.dts` through the same `GuiWindHud` pose (`wind-arrow-pose.ts`, `bin:0x4e8f60`); `work/t-275/calib.ts` renders the arrow at 36 camera yaws under a known wind (`work/t-275/calib/a00..a35.png`); `work/t-275/arrow.py` matches each original arrow crop (`work/t-275/hud/`) to those by mask IoU (ring pixels excluded, parabolic refinement; IoU 0.46 to 0.70), `work/t-275/wind.py` turns the camera-frame angle to a world direction with the record's camera matrix (world_5 matrices from `cameras.md`, its `cameras.json` holds raw ints). Colour thresholds fail on the yellow `masked-rect` and the green `dirigible-sky` backgrounds, so those two use a stricter test (same script). Table: `work/t-275/wind.json`.
- **Re-capture.** On a `git archive HEAD` export (`work/t-275/head/`, 29be142, so the uncommitted interior/fog edits do not enter) with each map's original capture script (`cap-<map>.ts`, copies of T-234/T-233/T-235/T-237's with `APP_DIR`), twice: `b/` (the sim's own random wind, as before) and `a2/` (scenario wind from `wind.json`). Scored with each task's masks and `frame-compare cells` (50 px, 13/255); `work/t-275/score2/`, `scores.json`. The HUD crops in `arrows-compare.png` show the port's digits and arrow equal the original's in all 16 a2 frames (b has 36 and another direction in every frame).
- **Failing cells before (b) -> after (a2)** (compared cells in brackets): world_4 crater-rim 51 -> 15 `[161]`, bridges-lava 50 -> 47 `[147]`, masked-rect 8 -> 8, under-lava 0 -> 0 (PASS); world_5 bridge-near 3 -> 1, south-far 0 -> 7 `[109]`, west-wide 0 -> 1, north-spawn 2 -> 1; swamp shore-tomb 21 -> 21, smoke-water 157 -> 94, east-island 9 -> 20, under-fog 0 -> 0 (PASS); metalworld_2 platform-pier 77 -> 69, platform-far 48 -> 49, inside-acid 40 -> 24, dirigible-sky 95 -> 28 (sync-clock frames, t-237 `score-sync.sh` pattern: 77 -> 69, 48 -> 49, 40 -> 22, 98 -> 32). Every pair was viewed.
- **What still fails, and why.**
  - world_4 crater-rim, 15 cells: the plume now matches; the left 9 cells (150-250, 400-450) are the glow strip at the horizon (port +14..+20 G/B), 70/71 (350-400, 150), 57, 209, 230 on the sun and right edge, 236/237/259/260 at the bottom (port +20..+30). The first group is the T-263 far-lava gap, not smoke; the rest are small and at the sun.
  - world_4 bridges-lava, 47 cells: random placement of large MagmaSmoke_4 sprites (size 49.8 m, 37 alive, 30 m from the eye). Same camera, same wind, five later instants of the port's own cloud (`work/t-275/cap-var.ts`, `var/world_4/`, 1.1 s steps, `score2/var-bridges-lava*.txt`): 91, 18, 29, 19, 24 failing cells. So one instant is not a measure of the rule; the fixed `sgRandom` seed 1 cannot be sampled any other way. The 18 that remain in the best instants are cells 90/111/132/153 (300, 200-350, sky strip) and the far lava right (700-1000, 300-450, port +13..+29 G/B at 850-1000, -12..-20 at 700-800); not isolated to smoke or to the lava fog.
  - world_4 masked-rect 8 (unchanged): the same wind does not move it, so it is not smoke (T-234's open gap).
  - world_5 south-far 7 (was 0): green smoke columns (`bridge-near` sits beside them) at the right and left edge of the frame; the port's is a random realisation, the b frame happened to pass. Not a rule.
  - swamp smoke-water 94 (was 157), east-island 20 (was 9): sky and lake haze; the original's frame has pale fog over the water and a different lightning/cloud state; `east-island` rose because the wind direction changed the cloud scroll against an original cloud state the port does not reproduce (clock, T-235's lightning/cloud notes). Not isolated here.
  - metalworld_2 (dirigible-sky 28, inside-acid 24, platform-far 49, platform-pier 69): the green haze (sky cloud scroll follows the wind, cloud clock `t-237/exp.ts`) and the platform floor; the remaining cells are clock-dependent cloud, not particles. T-237 is open on them.
  - No cell was masked here; masking random state is the owner's call.
- **Possible port defect (not fixed, proposed title): "world_4 Magma far-lava and horizon glow brighter than the original at the right horizon of bridges-lava and the left horizon of crater-rim" (T-263/T-234 lava fog; port +14..+29 G/B on cells 165-166, 185-188, 208-209 of bridges-lava and 171-173, 192-194 of crater-rim).**
- **Review.** `work/review-t275/` (port under the original's wind vs original, failing cells outlined, with the before frame as a second compare, one note per item). It starts (`READY`, `manifest.json` answers 200, scratch run on port 18793, stopped by its own timeout). Answers are the owner's.
- **Not done.** The cell oracle is still not met (crater-rim 15, bridges-lava 47); the owner decides whether the rest is random state. The Port and test box stays open; the proposal for `run.py` is in Notes. All servers, browsers and the review board were stopped.

### Validation (re-architect Opus, 2026-11-12)

**Verdict: the method is sound. T-275 closes on `crater-rim`, with `bridges-lava`'s residue handed to T-279 and T-280**
(the owner's decision, in Questions). Done once the orchestrator records that scope split against the oracle's
"both frames". HEAD `6e213e7` on the export `work/batch-1112-val/head/`, under the locks. Files are in `work/batch-1112-val/t275/`.

- **Speed: PASS.** `clientCmdSetWind` → `WindSpeed.setValue(mCeil(%ST * $SpeedUnit[...,factor] * 2.0))`, factor 3.6 (`work/scripts/decompiled/base/client/game.cs:44,52`). `updateWind` takes `%ST = getRandom(1, 7)`, an integer, and a random unit direction (`base/server/game.cs:1483-1500`). Checked mapping: 22 → 3, 36 → 5, 44 → 6. The digits read 22 in the original's `crater-rim` and `bridges-lava`, 22 in the port's `a2`, and 36 in `b` (`work/batch-1112-val/t275-digits-check.png`).
- **Direction: PASS on two frames, checked by eye** (`work/batch-1112-val/t275-arrows-check.png`, columns: original, calibration either side, `a2`, `b`):
  - the `crater-rim` arrow lies between calibration `a08` and `a09` (fitted 82.3°);
  - the `bridges-lava` arrow lies between `a17` and `a18` (174.0°);
  - both are identical to the port's `a2` and unlike `b`.

  The four world_4 frames give world angles 6.0 to 8.5°, which is consistent.

- **Fresh capture, `crater-rim`: PASS.** Scored with the T-234 masks (dated 01:24, before this task): matched wind 15/161 failing (`score-a2.txt`), the sim's own wind 51/161 (`score-b.txt`). 51 → 15 is confirmed. The plume over the left sky matches the original under the matched wind and is missing under `b` (`crater-rim-trio.png`).
- **"Wind as a capture input, never a port constant": sound.**
  - The wind is random per turn in the original's script, so a port constant would be a per-map rule with no source.
  - The committed test passes the wind as an argument (`world-emitters.test.ts`, `CAPTURE_WIND`), and no renderer or simulation file changed.
  - The calibration belongs with the capture records. The `run.py` logging proposal in Notes (`Sky.windVelocity` per spot) is the right long-term fix. It should become a task when the next Proton launch is approved: "T-229 run script logs `Sky.windVelocity`, `noWind` and the match clock per spot".
  - Every map comparison should use `wind.json` from now on (T-237, T-276, T-279, T-280).
- **What remains for the oracle:**
  - `crater-rim` is approved by the owner. Its 15 cells are T-263/T-279 lava glow, the sun and the frame edge.
  - `bridges-lava` was rejected, and its two gaps are filed (T-279 glow, T-280 lower-right effect).
  - The "Port and test" box can be ticked as "no port change needed, test added". The emitter matched the original, and attempt 1's pixel samples show it.

### 2026-11-12 orchestrator: closed

The owner's split is recorded: `crater-rim` approved; `bridges-lava`'s two gaps belong to T-279 (far plane and lava-smoke glow) and T-280 (the destroyed bot's explosion, a capture artefact). T-275's own scope is done; moved to `done/`.
