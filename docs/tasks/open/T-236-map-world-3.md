# T-236: The port plays `world_3` (Water World)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `world_3`: (1) `asset-pack --mission world_3` builds; (2) `?map=world_3` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map world_3` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `world_3.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 1/3
- **Depends on:** T-224, T-225, T-226, T-204, T-229

## Objective

`?map=world_3` loads `world_3.mis` with everything the map owns taken from the original's data, each value cited, and plays
a full match. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md), section `world_3`.

## Map-specific work

- All 20 spawns are about 145 units under the water surface (291.8): the whole match is underwater (T-198 physics,
  `water-eye.ts`). Add a sim test on a map where every bot is at coverage 1.
- Two `Movie`s (`whale1.mv`, `whale2.mv`, `whaleActorData` -> `whale.dts`, `fxdata.cs:89`), each with one key at tick 0:
  `playThread(0,"ambient"); PlayAudio(0,SFX_Whales)`. The reader takes one movie and one actor datablock today; play the
  `ambient` thread and the 3D loop from the movie's script keys.
- `fxFoliageReplicator(kelp)` with `AllowOnTerrain 0`, `AllowOnWater 1`, `AllowWaterSurface 0`: placement needs a water
  probe in the Rust placer (`foliage-wasm.ts`).
- 10 `BubblesEmitterNode` (T-225); fog volumes 2/3 (T-204); 14 `TSStatic` (column, ruin, steelship, steelship2).

## Done when

- [x] Pack builds; content and sim-derive blob for `world_3`
- [x] Match starts and plays to a verdict by `?map=world_3`
- [x] Sim determinism and replay validation tests
- [x] Lightmap byte-exact (T-229)
- [x] Environment unit tests re-read the `.mis`
- [ ] Frame by the cell rule, owner-approved

## Questions

- **2026-11-16 owner (second owner review 2026-11-16 (`work/review-2026-11-16-second/review-result.json`, SwiftShader frames)):** world_3 after T-284 and T-299: approve. Whale: "Whale looks right. Missing kelp underwater" (T-285). Remaining: kelp (T-285), whale cells by score (T-323), the `ship-bubbles` right red band (untriaged).
- **2026-11-16 owner (review-board `work/review-2026-11-16-owner/` (real-GPU 800x600 frames, T-311 records)):** world_3: only the whale (T-284) and the kelp (T-285) are wrong; also the bot orientation is wrong on `ship-bubbles` ("we should work to fix that", T-299).

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12): items 1-5 PASS; item 6 FAIL on two of three frames (not approved)

- **Item 1 PASS.** `asset-pack build --ktx ~/.local/opt/ktx-4.4.2/bin/ktx --mission world_3` (`work/t-236-pack.log`): `PASS asset-pack: 100 assets ... 0 missing; 48 TSStatic objects match the content pack`. It wrote `whale1.json` (12 transform keys, 1 script key, 47072 ms) and `whale2.json` (40672 ms) itself; `whale.glb` (skinned, 4 detail levels, 1 `ambient` clip), `kelp.webp`, `sky_05` are in the pack and the manifest (91 entries). `sim-derive derive --map world_3` PASS (4 shapes, 132 hull planes equal, 65536 heights equal); `fixtures --ticks 4000 --sim-wasm` PASS; `botzin-validate check`: VALID ticks=4000 on peer0, peer1, pristine, INVALID tick 3180 on `one-input-changed`; unit test `world_3_derives_and_its_replays_validate` ok (35 s) (`work/t-236/rust-gates.log`).
- **Item 4 PASS.** `asset-pack lighting` on `work/t-229/world_3/world_3_26224d87.ml`: the webp is `cmp`-identical to T-229's and the `.rgb5551` decode is `cmp`-identical to `original-terrain.rgb5551` (524288 bytes).
- **Item 3 PASS.** `cargo test -p botzin-sim --test world_3 -- --ignored`: 11/11 (new `packages/sim/tests/world_3.rs`, clippy `-D warnings` clean): heights over 51 x 45 vertices (ground 0..160, all under the surface 291.8); the one empty square (outside the area); ray casts; the one `OceanWater` block and the `DeepWater` trigger re-read from the `.mis` (kill box x -540.7..159.3, y 133.5..833.5, **z 4..54**); the accept mask covers every vertex of the area; every one of the 20 spheres' points has ground between 54 and the surface, water coverage exactly 1 for every bot box, no kill volume; over 64 seeds every bot of a match is at coverage 1 with `OceanWater` drag = armor drag x viscosity 2 and alive and unhurt after 120 ticks (the coverage-1 map test); a bot on the seabed where its box reaches the volume dies of `DeepWater` (459 vertices of the area do, 929 lie under the volume's floor at z 4 and do not), score -2, the other bot unhurt; the 14 statics (3 rotated, scale 1) place their hull centroids as the mission's axis-angle says; 64 seeds start deterministically; 4000 ticks (8 explosions) replay with a rollback every tick twice. **Finding:** the kill volume is not unreachable: the seabed dips to 0 inside the mission area, so a trench bot is killed; no spawn is.
- **Item 5 PASS.** `map-environment.test.ts` (32 tests): `world_3` joins the "every value is on its line" loop (sky 17, sun 47, terrain 57, water 371, fxSunLight 573) and `describe('world_3 reads from the content')` (sun, sky, three fog volumes `[100,0,75] [300,150,150] [300,150,150]`, `detail1`, water block, kelp fields on `world_3.mis:630-681`, two `Movie` objects).
- **Item 2 PASS** after two fixes (first run timed out 3 x 90 s: `?map=world_3` stopped at `sceneryOf`, which refused `whaleActorData`; kept as `work/t-236/e2e-attempt1-timeout.log`, the second run is `e2e.log`): `bun run e2e/run.ts --mode map-world_3` (new mode): ready, 4 bots alive, **all under the surface** (so the shared check `e2e/map-match.ts` now asks for the side of the surface the spawn spheres are on, from the content), first turn starts, killing client 1's bots ends the match with team 1 winning, console and page errors empty.
- **New port code (all generic, from the movie JSON and the mission):** (a) every `Movie` is read (`environment.movies`, `movie` stays the first); `sceneryOf` accepts `whaleActorData` (`fxdata.cs:89`) and splits blimp from ambient actors (`SceneScenery.actors`); `match-scene-objects.ts` draws each ambient actor with its own Rust movie, the threads its script keys start (`playThread(0,"ambient")`, the `ambient` clip loops), the largest detail level only (`HYPOTHESIS`: the engine picks the level by projected size) and a skeleton-aware clone (the whale is skinned; `Object3D.clone` made it invisible: found by the frame). Unit tests in `map-scenery.test.ts` (2 new). (b) The kelp: the replicator's ray now meets water (`WaterBlock::castRay`, `tge14 waterBlock.cc:967`: surface plane inside the block, accepted by the fluid mask; `HYPOTHESIS` that the rectangle with terrain under the surface equals the mask, true without `removeWetEdges`): `packages/terrain` `foliage_ground.rs` `Water`, optional water section in `foliage_content.rs`, encoded by `foliage-wasm.ts` from `mapEnvironment.waters`; 2 Rust tests, 13 terrain tests pass, clippy clean, `terrain.wasm` rebuilt. 1000 kelp billboards are now placed (none before: terrain-only ground made every hit a refused terrain hit).
- **Not done / not mine:** the whale's **audio** (`PlayAudio(0, SFX_Whales)` key) and the `SFX_Whales` loop are not played; the movie sound path is dirigible-only.
- **Item 6 FAIL (not approved).** Captures by `work/t-236/capture.ts` (camera records of `work/t-229/world_3/frames/cameras.md`; three frames, `ruins-far` has no matrix and is skipped), 1024x768, port under the matched wind, masks `work/t-236/make_masks.py` (HUD x 1.28, and one bot-plus-tag rectangle `[405,293,190,252]` measured on the three original frames; T-271's bot heading is 180 degrees off, so the bot is masked; nothing else is masked), scores `work/t-236/score/` (`score.sh`, cells 50 px, bound 13). All six PNGs viewed.

  | Frame         | Compared | Failing | Verdict |
  | ------------- | -------- | ------- | ------- |
  | ruins-columns | 189      | 17      | FAIL    |
  | ship-bubbles  | 189      | 10      | FAIL    |
  | ruin-high     | 189      | 0       | PASS    |
  - **Wind (capture input, `work/t-275/wind.json` method).** The HUD reads 36 KM/H (ST 5) on all three frames; the arrow matched against `work/t-275/calib` masks (IoU 0.60-0.68, as the other maps) gives 200.9 deg on the two frames with an identity camera and 263.2 on ship-bubbles; turned by each record's camera columns the world direction is (0.358, -0.934) and (0.344, -0.939): scenario `{"wind":{"direction":[0.351,-0.937],"speed":5}}`, `world_3` is not in `wind.json` (to add). Under water it changes no pixel that was compared.
  - **Whale clock (capture calibration, owner to accept).** The movie time is the record's sim time (`T229REC sim=`: 122003, 129816, 138071 ms) minus 102 s: `work/t-236/whale-fit.ts` projects `whale1`'s pose (`packages/movie`) through each camera record; at 20.0 s it is at the whale's place on `ruins-columns` (screen about (506, 203)), at 27.8 s at the tail's place on `ship-bubbles` (about (620, 148)), and at 36.1 s off screen on `ruin-high`, as the originals show; `whale2` is behind the camera in all three. One offset explains three frames, so the port's whale lands on the original's (viewed). Fed through `match.sceneTime`. Not a port constant.
  - **ruins-columns, 17 cells (whale body, x 200-750, y 50-250; one at (300,350)).** dG +20..+39, dB +27..+54 (port whale `(47,140,179)`, original `(39,117,138)`). Cause: shading, not placement. `HYPOTHESIS`: the original fogs and lights an `Actor` by its origin distance as `ShapeBase::prepRenderImage` does (`world-fog-shapes.ts` for statics); marking the holder with `markFogOrigin` changed no pixel, so the whale's own material path (lighting and the volume fog) is what differs; not isolated. Cell 153 (300,350) is the kelp bush the original shows at about (320,390): 1000 kelp are placed but not there (the placement sequence or the draw; not isolated).
  - **ship-bubbles, 10 cells.** The whale (cell 74, brighter) and 8 cells of open water at x 700-850, y 50-200 with dR +14..+17 only. `HYPOTHESIS`: the far water surface seen from below (T-253's wave phase); the T-253 clock sweep was not run (the cells are not at a waterline).
  - Bubbles (random content) and the bot's bubbles need no mask: no cell fails on them.

- **Review board.** `work/review-t236/manifest.json` (3 items); `botzin-review-board serve ... --port 8798`: started, HTTP checked, stopped.
- **Proposed follow-up tasks.** (1) "Ambient actors (whales) are lit and fogged as in the original (world_3 `ruins-columns`, `ship-bubbles`)"; (2) "World_3 whale audio: `PlayAudio(0, SFX_Whales)` from movie script keys, 3D loop"; (3) "Kelp placement matches the original's positions on world_3 (kelp bush at `ruins-columns` (320,390))"; (4) "Far water surface from below at ship-bubbles: R +15 strip (T-253 sweep)"; (5) add `world_3` to `work/t-275/wind.json`; (6) `ruins-far` has no camera matrix (T-229) and is unscored; (7) actors pick their detail level by projected size.
- **Files changed:** `packages/sim/tests/world_3.rs` (new), `packages/terrain/src/foliage_ground.rs`, `packages/terrain/src/foliage_content.rs`, `apps/game/e2e/run.ts`, `apps/game/e2e/map-match.ts`, `apps/game/src/renderer/map-environment.ts`, `map-environment.test.ts`, `map-scenery.ts`, `map-scenery.test.ts`, `match-scene-objects.ts`, `foliage-wasm.ts`, `foliage-placement.ts`, `match-engine.ts`, `tooling/sim-derive/src/tests.rs`, this file; under `work/` (git-ignored): `t-236/`, `t-236-pack.log`, `review-t236/`, `converted/` (pack, `world_3_light.webp`), `packages/terrain/dist/botzin_terrain.wasm` rebuilt.

### Validation (re-architect, Opus, 2026-11-12): items 1-5 PASS; item 6 FAIL (defects) and awaiting owner

Scope: `6a7bf26` (diff of the world_3 parts), the Attempt 1 logs, the three heat frames under `work/t-236/score/`. Re-ran headless:
`cargo test -p botzin-sim --test world_3 ... -- --ignored` 11/11 (`work/runs/8befc27-45fe11bc15fef4c4/sim-maps.result`),
`cargo test -p botzin-terrain foliage` 6/6 (`terrain-foliage.result`), `bun test map-environment.test.ts
map-scenery.test.ts` 43 pass and eslint clean on the touched renderer and e2e files (`bun-maps.result`; the lint/tsc
errors T-238 reported in world_3 code pass eslint now; tsc was not re-run, because `match-engine.ts` is being edited). No browser, no Proton.

- **Item 1 PASS** (`work/t-236-pack.log`, `rust-gates.log` read). **Item 4 PASS.**
- **Item 3 PASS.** Spot check against `work/scripts/embedded/base/data/missions/world_3.mis`: `WaterBlock` at :400
  (z -508.2, scale z 800: surface 291.8), `Trigger` at :730-737 (position y 833.491, polyhedron y -1, scale 700 700 50,
  z 4: box y 133.5..833.5, z 4..54, `DeepWater`), as the test pins. `whaleActorData` -> `whale.dts` at `fxdata.cs:89`, as cited.
- **Item 2 PASS, with a process note.** The worker edited `e2e/map-match.ts`, the shared check that is this item's oracle.
  I reviewed the edit as validator: it replaces the hard-coded "above the surface" clause (a property of the earlier maps,
  not a rule of the game) with "the side the mission's spawn spheres are on", read from the content; earlier maps keep
  `z > surface` unchanged, and the world_3 clause `z < surface` agrees with the sim test
  `every_spawn_is_above_the_terrain_and_fully_under_the_water`. Not a loosening; accepted. Next time, file the edit for the
  validator instead of making it. Log `work/t-236/e2e.log` 7/7; re-run after T-279 (below).
- **Item 5 PASS** (32 tests in the file pass; world_3 joins the per-line loop).
- **Calibrations kept out of game code: PASS.** The whale clock (sim minus 102 s) and the wind `(0.351,-0.937)` live only in
  `work/t-236/capture.ts`; `sceneTime` is the pre-existing T-110 dev seam (`match-engine.ts`), and the diff has no such constant.
- **Port code notes (not blocking):** `AMBIENT_ACTOR_DATABLOCKS` (`map-scenery.ts`) names `whaleActorData` as ambient by a
  constant with no citation to what in the original separates it from the blimp (smoke, engine loop); the largest-detail
  choice and the kelp water hit are labelled `HYPOTHESIS`. Whale audio (`PlayAudio(0,SFX_Whales)`) is not played.
- **Item 6 FAIL (defects; the owner has not reviewed these frames).** Viewed the heat frames:
  `ruins-columns` 17 failing cells (whale body brighter and bluer in the port, dG +20..+39, dB +27..+54; cell 153: the
  original's kelp bush at about (320,390) is absent in the port); `ship-bubbles` 10 (whale cell 74; open water x 700-850,
  y 50-200, dR +14..+17); `ruin-high` 0. Gaps: (a) the ambient actor's lighting and fog, (b) kelp placement
  against the original's, (c) the far-water strip, untested against T-253. The whale clock is a capture calibration
  that the owner still has to accept. File the proposed follow-ups (1)-(6) of Attempt 1 before attempt 2. `ruins-far` is unscored (no camera record).
- **Browser check for the orchestrator (after T-279):** `e2e/run.ts --mode map-world_3`.

### T-306 re-score at 800x600 (2026-11-14, worker note, not an attempt)

Port rendered at 800x600 from the T-229 record and bilinear-scaled to 1024x768 (`apps/game/e2e/map-capture.ts`, scaler: `docs/research/original-capture-scaling.md`), `frame-compare cells` with this task's `work/t-236/masks`, real GPU. Run record `work/runs/a161dbf-890d7936aaba8f31/t306-world_3.result` (log `work/t-306/rr-world_3.log`; frames `work/t-306/world_3/`).

| Frame         | Compared | Failing |
| ------------- | -------- | ------- |
| ruins-columns | 189      | 189     |
| ship-bubbles  | 189      | 189     |
| ruin-high     | 189      | 189     |

All cells fail: a uniform red offset of about +20 over the whole frame against T-236's own 1024 frame (red mean 72.8 vs 52.8 on y 300-700), identical on a native 1024 render, so it is not the scaler. `HYPOTHESIS`: a port change since T-236's capture on 2026-11-12 (T-284 `62dd41f`, ambient for shape light, landed 2026-11-14); not isolated.

### Re-score on the real GPU with sRGB screenshots (T-311 phase 2, 2026-11-14)

`map-capture.ts run world_3` on the RTX 3070 (`nvidia/ampere`), launched with the sRGB output switches, no embedded profile; failing cells per
shot, T-306's real-GPU number in brackets: ruins-columns 17 (was 189), ship-bubbles 5 (189), ruin-high 0 (189). Record `work/runs/707daf5-1448200c9ff812c2/t311-world_3.result` (frames `work/t-311/maps/world_3/`). Failing cells are the map's own
gaps, not oracle failures.
