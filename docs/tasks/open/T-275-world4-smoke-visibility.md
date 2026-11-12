# T-275: world_4's smoke and fog show as in the original

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when world_4's `crater-rim` and `bridges-lava` frames show the smoke/fog the original shows (owner,
  2026-11-12: "I don't see smoke on the port on world 4 like I see the green smoke on world 5"; "world 4 is missing a fog
  or smoke"), with the cause found in the original's code and data (the `VolcanoSmoke`/`MagmaSmoke` datablocks, emission,
  lifetime, size, colour, additive blend on the 8-bit framebuffer, the emitter box after T-261, any fog), cited and ported
  with tests; the cells of both frames score by the cell rule and the owner approves them in review-board.
- **Attempts:** 1/3
- **Depends on:** T-261

## Objective

T-263 found the original's world_4 sky carries a flat additive 5:1:1 smoke layer the port lacks; T-261 made the volcano plume
draw but the cells stay (crater-rim 51, bridges-lava 50 failing).

## Done when

- [x] Cause cited (attempt 1: the capture wind differed; emitter rules match)
- [ ] Port and test
- [ ] Both frames score; owner approves

## Notes / evidence

- `work/t-263/`, `work/t-261/`, `work/t-234/`; `tasks/done/T-263-*`, `tasks/done/T-261-*`.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12): the emitter model matches the original; the world_4 frames were compared under a different wind

- **Measured density.** At sample pixels of `crater-rim` (T-263's texel method, `work/t-263/texel.py`) the original and the port frame under the original's wind agree within a few levels: (250,150) orig 254,122,67 vs port 255,117,62; (300,300) 254,180,93 vs 255,185,98; (450,250) 254,123,51 vs 255,119,48; (30,330) 254,169,76 vs 255,169,76 (sky texel there 153,83,27 / 233,128,40 / 200,105,34 / 253,150,45). So alpha, size, colour, lifetime, period and the additive blend are not the gap (nothing in `world-emitter-data.ts`, `particles.rs` or the layer needs changing).
- **Cause.** The port frames of T-234/T-261 had the sim's random wind (`updateWind`, `script:base/server/game.cs:1483-1507`: `ST` 1..7, random direction): hud wind `(-0.40, 0.917) x 5` (`work/t-275/c1/capture.json`); the original's HUD reads 22 KM/H in both frames, `mCeil(ST * 3.6 * 2)` (`script:base/client/game.cs:52`), so `ST` 3, and its wind arrow points at the player camera's left in `crater-rim` and straight toward the camera in `bridges-lava` (`work/t-275/arrows.png`), about `(0, 1)`. Particles accelerate along the wind (`bin:0x5084ca`), so the plume of `volcano_smoke` (31 m ahead of the `crater-rim` eye) was blown off the frame in the port and stood in front of the camera in the original (the large pink/white excess of `work/t-263/diff-crater-rim.png`).
- **Evidence.** Port with `?scenario={"wind":{"direction":[0.2,1],"speed":3}}` (arrow matches the original's): `crater-rim` 53 -> 19 failing cells (`work/t-275/score/w1-crater-rim.txt`); direction `[0.45,1]` 37; `bridges-lava` direction `[0,1]` 50 -> 44 (`[0.2,1]` 54, `[0.45,1]` 65), arrow identical to the original's. World_4 cells still fail: the particle positions are random per run (the port's seed is fixed, the original's is not), e.g. the port's `bridges-lava` has a close puff at the lower right (MagmaSmoke_4 sprites crossing the terrain, same in all three winds since the generator is deterministic) that the original's frame lacks, and the original has diffuse smoke in the upper sky the port's seed does not put there. `HYPOTHESIS`: this is realisation variance (36 particles per node), not a rule; the cell rule at 50 px cannot pass a random cloud. Also `HYPOTHESIS`, not isolated: before `onGameRunning` (`game.cs:389`) the original's wind is the mission's `windVelocity` (-3.9351, 4.52935, 0), so shots taken seconds after the start hold particles emitted under it; the T-229 records give no wind or match-clock history to model it.
- **Change.** No renderer or Rust change. Added the test `world_4 smoke under the original capture wind (T-275)` in `apps/game/src/renderer/world-emitters.test.ts` (the volcano draws in view of the `crater-rim` eye in steady state under wind `(0, 3, 0)`); 10 tests pass, eslint and prettier clean. Scratch: `work/t-275/` (`capture.ts`, `run.sh`, `score.sh`, `probe.ts`, frames `c0 c1 w1 w2 w3 w4`).
- **Not done / for the owner.** The cell oracle is not met (crater-rim 19, bridges-lava 44 failing at best), and the owner review is open. Proposal: re-capture the original's world_4 with the wind logged (`echo(Sky.windVelocity)` in the run script) or compare statistically; a wind-matched port capture needs the recorded wind in `work/t-229`'s run. World_5 and swamp were not re-run (no render file touched).
