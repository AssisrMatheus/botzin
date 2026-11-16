# T-238: The port plays `deadcolony` (Dead Colony)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `deadcolony`: (1) `asset-pack --mission deadcolony` builds; (2) `?map=deadcolony` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map deadcolony` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `deadcolony.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 1/3
- **Depends on:** T-012, T-228, T-230, T-231, T-203, T-204, T-229

## Objective

`?map=deadcolony` loads `deadcolony.mis` with everything the map owns taken from the original's data, each value cited, and plays
a full match. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md), section `deadcolony`.

## Map-specific work

- 8 `InteriorInstance` (`bda` x3 scale .5, `bdb` x2, `bdc` x2 scale .5, `bdd` scale .7; T-012, T-228).
- No `emptySquares` (T-224), no `WaterBlock` (water optional, T-224), `MissionArea` without `Texture` (does the wire
  wall draw? `mission-area-wall.ts`).
- `sky_wz.dml` with 3 cloud layers and `fxSunLight` `BlendMode 2` (T-231); `Lightning` (T-203); live fog (T-204).
- `fxShapeReplicator(rocks)` with `Interactions 1` and `LittleRocks` (T-230); terrain with 5 `warzone` materials.
- Case trap: `~/data/shapes/Rocks/Rock1/rock1.dts` against `shapes/rocks/` on disk.

## Done when

- [x] Pack builds; content and sim-derive blob for `deadcolony`
- [x] Match starts and plays to a verdict by `?map=deadcolony`
- [x] Sim determinism and replay validation tests
- [x] Lightmap byte-exact (T-229)
- [x] Environment unit tests re-read the `.mis`
- [ ] Frame by the cell rule, owner-approved
- T-228 validator (2026-11-12): the shell's shape blob (`apps/game/src/match/shape-blob.ts`) does not yet carry a map's
  interior `.dif` keys, so `?map=` cannot hand the sim its interiors; add them generically before the e2e item. Render
  side: the `.glb` from `tooling/dif-to-gltf` (T-012) still has to reach the asset pack and the renderer.

## Questions

- **2026-11-16 owner (second owner review 2026-11-16 (`work/review-2026-11-16-second/review-result.json`, SwiftShader frames)):** deadcolony: still wrong. "rocks-terrain is indeed failing. Also bot shadow is missing." `rocks-terrain` is T-301; the bot shadow is filed as T-324. `bda-spawn` scores 0 failing against the Proton frame (T-289).
- **2026-11-16 owner (review-board `work/review-2026-11-16-owner/` (real-GPU 800x600 frames, T-311 records)):** deadcolony: only the `bda-spawn` sky (T-289), the bot heading (T-299) and the `rocks-terrain` bars (T-301) are wrong.
- **Owner, 2026-11-12 (review-board `work/review-1112-owner/review-result.json`):** first look: something looks wrong (note it) ("Missing some lighting, maybe baked lightmaps or AO. something is indeed missing"). The frame predates T-270's interior lighting; T-270 attempt 2 re-checks.

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12): items 1-5 PASS; item 6 FAIL (not approved), causes classified

- **Item 1 PASS.** `asset-pack build --mission deadcolony --ktx ...` (`work/t-238/pack.log`): `PASS asset-pack: 122 assets ... 0 waiting, 1 absent, 0 missing; 36 TSStatic objects match`; the eight `deadcolony_interior<N>_lm.webp` and `rock1`/`little_rocks` are in the pack. `sim-derive derive --map deadcolony` PASS (7 shapes, 26648 hull planes and polygons equal), `fixtures --ticks 4000 --sim-wasm` PASS (peers agree, 14 tamper cases), `botzin-validate` VALID ticks=4000 on peer0, peer1, pristine, INVALID tick 3180 on `one-input-changed` (`work/t-238/derive-fixtures.out`); T-228's `interior_tests::deadcolony_derives_and_its_replays_validate` re-run: ok. No `tests.rs` hunk needed.
- **Item 4 PASS.** `asset-pack lighting --input work/t-229/deadcolony/deadcolony_561bd144.ml --out ...`: the webp is `cmp`-identical to T-229's and the `.rgb5551` to the original's memory dump (`work/t-238/lighting.log`: `WEBP_IDENTICAL`, `RGB5551_IDENTICAL`).
- **Item 3 PASS.** New `packages/sim/tests/deadcolony.rs`, `cargo test -p botzin-sim --test deadcolony -- --ignored`: 8/8: terrain and area re-read from the `.mis` (no `emptySquares`, no `WaterBlock`, no `Trigger`, `windVelocity` = `skyWind`); eight `InteriorInstance` (3 bda, 2 bdb with one outside the group, 2 bdc, 1 bdd; scales .5/.7/.5/.5/.5/.5/1/1) and two `TSStatic` equal the mission in file order; 14 spawns re-read (7 per team, each centre above the ground, all 14 casts hit); both `fxShapeReplicator`s' fields equal the mission, 100 server rocks (`Interactions 1` only), all 100 solid down their middle; the `Lightning` rule read from the mission (5/min, `400 400 800` at `106.038 -101.95 320.3`, `chanceToHitTarget 1`), strike points of 200 indices inside its box, the turn client's bot struck and a roofed bot not; fog volume `700 0 700` live, volumes 2 and 3 `0 0 0`, three cloud layers, `sky_wz.dml`; 64 seeds start deterministically (bot on the surface the world reports or on its sphere's `z`, inside its team's sphere); 4000 ticks (9 explosions) replay with a rollback every tick twice. Sim crate clippy `-D warnings --tests` and rustfmt clean.
- **Item 2 PASS.** `e2e/run.ts` mode `map-deadcolony` (`DEV_ONLY`, `groups`, `mapMatchChecks('deadcolony')`): ready, 4 bots alive in the area, first turn, the Lightning's first strike at tick 381, killing client 1's bots gives team 1 the win, console and page errors empty (`work/t-238/e2e.log`). `e2e/map-match.ts` read `water[0]` unconditionally, which a map with no `WaterBlock` breaks; another worker's change to the same check landed meanwhile (the log shows its wording), so I rely on that.
- **Item 5 PASS.** `map-environment.test.ts` `describe('deadcolony reads from the content (T-238)')`, 2 tests: sun, sky (`sky_wz.dml`, visible 800, fog 55, colour), one live fog volume `700 0 700` percentage 1, three cloud layers (heights .5/.2/.1, speeds .011/.015/.004, wind), flare `BlendMode 2`, no `emptySquares`, no water, one Lightning; and every value on its line of `deadcolony.mis` (sky 16, sun 46, terrain 56, fxSunLight 280, Lightning 535). The file's 32 tests pass. (The shared `block` helper ends at a two-space `};` so I wrote an object reader that ends at the object's own `};`.) Two eslint errors and one tsc error remain in that file at the other worker's world_3 code (sort order at ~191, a JSDoc at ~986, `foliage?.foliageFile` at ~999), not mine.
- **Item 6 FAIL, not approved.** Wind: the original's HUD reads 22 KM/H in all four frames (`ST` 3, `script:base/client/game.cs:52`), and its arrow, read with T-275's calibration (`work/t-238/wind.json`, `hud/montage.png`), gives world direction `(-0.9998, 0.0215)` within 1.9 degrees across the four frames; the capture runs `?scenario={"wind":{"direction":[-0.9998,0.0215],"speed":3}}` (the mission's own `windVelocity` `(-3.29, -5.02)` is not it). Capture `work/t-238/capture.ts` (four records of `cameras.json`, `run-capture.sh`; yaw = the spot heading, T-271 not applied, bot masked); masks `make_masks.py` (HUD x 1.28, bot box fitted to the original's bot and name tag, one extra), cells `score.sh` (50 px, bound 13). Every pair viewed (`work/t-238/score/pair-*.png`). The one extra mask, `bdd-flare` `[0,335,250,80]`: the death explosion of the second bot that the capture script destroys draws as a fireball with debris at the left edge of the port frame only (a capture-harness artefact, `HYPOTHESIS` that it is that bot's explosion; without it 5 cells fail).

  | Frame         | Compared | Failing                         | Causes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
  | ------------- | -------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | bdd-flare     | 186      | 0 (5 before the explosion mask) | tower interior (T-270 lighting), terrain, rocks, sky agree                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
  | bdb-lightning | 186      | 0                               | three interiors, tank, LittleRocks agree                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
  | bda-spawn     | 186      | 88                              | the bot stands on `bda.dif` (terrain there is 134.4, the bot at 142.2) and the camera eye (21.7, -251.4, 143.4) is inside the interior's box (x 2..62, y -274..-238, z 124..144.5), so the interior fog pass takes the `distance === 0` branch (`osCamVector`, `interior-fog.ts`), the only frame of the four that does. The floor and walls are 12 to 20 levels darker in the port, deltas about `-12 -12 -10`, which is about 0.1 of the fog colour `(110,110,89)`: the haze T-270 found on metalworld_2's deck is missing here (floor (62,61,53) original, (50,50,43) port). The upper sky is 13 levels darker too (sky top (147,140,119) original, (132,131,106) port), the same with the animation clock moved (`*.sync.png` equal): not cloud phase, `HYPOTHESIS`: the sky at this heading, to isolate |
  | rocks-terrain | 123      | 18                              | cells in the upper band x200-650, y50-200 are +14..+21 (R, G, B alike) brighter in the port; the cage, the terrain and the bot match; no interior in view; `HYPOTHESIS`: sky or distant-terrain haze at this camera (z 72), not isolated                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

  Also: the wind arrow and the speed digits of the port equal the original's in all four frames; deadcolony's sky overall matched in bdd-flare (top (111,111,91) against (110,110,90)) and bdb-lightning.

- **Review board.** `work/review-t238/manifest.json` (4 items, highlights per failing cell); `botzin-review-board serve ... --port 8799` printed `READY`, `manifest.json` answered 200, stopped (`pgrep` empty).
- **Proposed follow-ups.** (1) Interior haze with the camera inside the interior's box (`bda-spawn`): the `osCamVector` branch against the original's `bin:0x579220`, with a test; (2) the upper band of `rocks-terrain` and the upper sky of `bda-spawn` (+14 / -13): isolate sky, fog volume or terrain haze at those cameras; (3) the capture script's destroyed-bot explosion (move it out of view or advance past it).
- **Files changed:** `packages/sim/tests/deadcolony.rs` (new), `apps/game/src/renderer/map-environment.test.ts`, `apps/game/e2e/run.ts`, `apps/game/e2e/map-match.ts`, this task file; `work/` (git-ignored): `t-238/`, `review-t238/`, `converted/data/terrains/deadcolony_light.webp`, pack output.

### Validation (re-architect, Opus, 2026-11-12): items 1-5 PASS; item 6 FAIL (defects) and awaiting owner

Scope: `6a7bf26` (the deadcolony parts), the Attempt 1 logs, the four heat/pair frames under `work/t-238/score/`. Re-ran headless:
`cargo test -p botzin-sim --test deadcolony ... -- --ignored` 8/8 (`work/runs/8befc27-45fe11bc15fef4c4/sim-maps.result`),
`bun test map-environment.test.ts map-scenery.test.ts` 43 pass, eslint clean on the touched files (`bun-maps.result`).
No browser, no Proton.

- **Item 1 PASS** (`work/t-238/pack.log`, `derive-fixtures.out` read). **Item 4 PASS** (`lighting.log`: `WEBP_IDENTICAL`,
  `RGB5551_IDENTICAL`).
- **Item 3 PASS.** Spot check: `deadcolony.mis:579-588` Lightning `position 106.038 -101.95 320.3`, `scale 400 400 800`,
  `strikesPerMinute 5`, `chanceToHitTarget 1`, as pinned. The HUD reading is consistent with the code: 22 KM/H is
  `mCeil(ST * factor * 2)` for ST 3 (`script:base/client/game.cs:52-55`).
- **Item 2 PASS** on `work/t-238/e2e.log` (7/7, lightning strike at tick 381, `surface: null` handled). The edit to
  `e2e/map-match.ts` is T-236's (reviewed there); re-run after T-279 (below).
- **Item 5 PASS** (2 deadcolony tests in the 32-test file; re-run green).
- **Calibrations kept out of game code: PASS.** The wind `(-0.9998,0.0215)`, speed 3 is only in `work/t-238/` capture inputs.
  The extra `bdd-flare` mask covers the capture harness's own explosion (particles, cell rule 2); accepted.
- **Item 6 FAIL (defects; the owner's only look was "something is missing").** Frames captured 11:00, after T-270
  (`44d8672`, 09:52). `bda-spawn` 88/186 failing (floor and walls about -12 per channel, upper sky -13) and `rocks-terrain`
  18/123 (upper band +14..+21) are real gaps, causes `HYPOTHESIS` (interior fog with the eye inside the interior's box,
  `bin:0x579220`; sky or haze at those cameras). **New finding hidden by the bot mask:** in `pair-bda-spawn.png` /
  `heat-bda-spawn.png`, the port draws the bot standing on `bda.dif` almost black, while the original's bot is fully lit.
  Possible cause (`HYPOTHESIS`): the shape's light comes from the terrain lightmap under the interior instead of the
  interior's own lighting. It is a defect, not random content; file it with the follow-ups (1)-(3) of Attempt 1.
- **Browser check for the orchestrator (after T-279):** `e2e/run.ts --mode map-deadcolony`.

### T-306 re-score at 800x600 (2026-11-14, worker note, not an attempt)

Port rendered at 800x600 from the T-229 record and bilinear-scaled to 1024x768 (`apps/game/e2e/map-capture.ts`, scaler: `docs/research/original-capture-scaling.md`), `frame-compare cells` with this task's `work/t-238/masks`, real GPU. Run record `work/runs/a161dbf-59a2acafd7f07d90/t306-deadcolony.result` (log `work/t-306/rr-deadcolony.log`; frames `work/t-306/deadcolony/`).

| Frame         | Compared | Failing |
| ------------- | -------- | ------- |
| bdd-flare     | 181      | 0       |
| bda-spawn     | 186      | 40      |
| bdb-lightning | 185      | 0       |
| rocks-terrain | 169      | 23      |

### Re-score on the real GPU with sRGB screenshots (T-311 phase 2, 2026-11-14)

`map-capture.ts run deadcolony` on the RTX 3070 (`nvidia/ampere`), launched with the sRGB output switches, no embedded profile; failing cells per
shot, T-306's real-GPU number in brackets: bdd-flare 0, bda-spawn 40, bdb-lightning 0, rocks-terrain 23 (unchanged from T-306: 0, 40, 0, 23). Record `work/runs/707daf5-b95041237c5b8aa6/t311-deadcolony.result` (frames `work/t-311/maps/deadcolony/`). Failing cells are the map's own
gaps, not oracle failures.
