# T-234: The port plays `world_4` (Vulcanic World)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `world_4`: (1) `asset-pack --mission world_4` builds; (2) `?map=world_4` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map world_4` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `world_4.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 1/3
- **Depends on:** T-224, T-225, T-226, T-227, T-229

## Objective

`?map=world_4` loads `world_4.mis` with everything the map owns taken from the original's data, each value cited, and plays
a full match. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md), section `world_4`.

## Map-specific work

- Two `Lava` blocks: `Magma_1` (`world_4.mis:515-546`) and `Magma_2` (`:547-576`, `removeWetEdges 1`); lava damage
  exists in the sim (`liquid.rs`) but no real lava mission was tested. Two `spawnpoint_9` spheres lie in `Magma_2`'s
  rectangle under its surface: the fluid accept mask (T-227) decides whether the sim refuses them.
- `raiseLevelAmount 50` is read only by `updateCataclism` (`game.cs:308-313`), off with `useCataclism 0`
  (`missionList.cs:41`): pin that in a test.
- `sky_redsky.dml`, terrain `lavadetail`, `sand2`, `rock`, `hotrock`; 12 `ironbridge` statics (non-uniform scale).
- 5 `ParticleEmitterNode` (`VolcanoSmoke`, `MagmaSmoke`; T-225); no kill trigger.

## Done when

- [x] Pack builds; content and sim-derive blob for `world_4`
- [x] Match starts and plays to a verdict by `?map=world_4`
- [x] Sim determinism and replay validation tests (the sim-derive unit test waits for phase B)
- [x] Lightmap byte-exact (T-229)
- [x] Environment unit tests re-read the `.mis`
- [ ] Frame by the cell rule, owner-approved
- T-225 validator (2026-11-11): `?map=` does not start yet: a sky texture is missing from the KTX2 manifest (`work/t-225-val/restart-swamp.log`, `diag.log`).
- T-246 validator (2026-11-11): the lava filter `(1, 0, 0, 0.6)` (`bin:0x484854..0x484873`) is unit-tested only; this map's frame
  check includes a camera under a lava surface.
- T-251 (2026-11-12): the scene pass draws the volcano node between `Magma_1` and `Magma_2` for an eye above 261.504, as
  the original's BSP does; with the exact additive layer on (ADR 0022) it still composites after both blocks. Check the
  crater-rim frame (`work/t-229/world_4/frames/crater-rim.png`) for it, and whether the smoke below `Magma_2`'s surface is
  hidden (`HYPOTHESIS`).

## Questions

- **Owner, 2026-11-12 (review-board `work/review-t275/review-result.json`):** `crater-rim` approved with the original's wind; `bridges-lava` rejected (red glow, T-279; an extra effect at cells 241-269, T-280).

- **Owner, 2026-11-12 (review-board `work/review-1112-owner/review-result.json`):** `world_4-crater-rim` reject ("I don't see smoke on the port on world 4 like I see the green smoke on world 5"); `world_4-masked-rect` approve; `world_4-under-lava` approve; `world_4-bridges-lava` reject ("Yeah world 4 is missing a fog or smoke "). The two rejections are T-275 (world_4's smoke/fog missing).

- 2026-11-12 (attempt 1, frame check): masks used beyond HUD and bot box, each justified; the owner decides. (a) `crater-rim`
  `banner-outdoorflash-animated` `[585,415,95,70]` (animated Greenland banner, as T-233). (b) `bridges-lava` `blimp-original-position`
  `[715,140,309,170]` and `blimp-port-position` `[940,70,84,130]` (`Movie(dirigible4)` position differs by clock). (c) `under-lava`
  `lava-surface-animated-phase` `[600,50,200,100]` (3 cells, the lava surface seen from below near the top: texture phase, dR +-20..26;
  like the ripples ruled animation on Islands, T-232). Not masked: the smoke plumes (see attempt log, they look like a port defect, not
  random content) and the far lava. Approve these three masks? Review board: `work/review-t234/manifest.json`.

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12): phase A done (items 1, 3, 4 PASS; 2 and 5 and 6 wait for phase B)

- **Why `?map=world_4` (and swamp) did not start.** `asset-pack build` rewrote `work/converted/ktx2-manifest.json` from only the
  missions it was given (`tooling/asset-pack/src/ktx_pack.rs` `build_once`: `textures` collected from this run's entries, then written).
  The dev server serves that file as `/__dev/ktx2-manifest.json`; `selectedTexture` (`apps/game/src/renderer/ktx-textures.ts:55-63`) throws
  "texture missing from KTX2 manifest" for any path not in it. T-232's last build (`Islands` + `iceland`) therefore left 44 entries and no
  `redsky_*` (world_4), `nightsky_*` (swamp) or `greenclouds_*`, though their `.ktx2` files were still on disk. It is not a per-map or
  sky-specific fault. **Fix (generic, `tooling/asset-pack`):** `merge_manifest` keeps an earlier manifest's entries whose selected file still exists
  and lets this build's entries win; idempotent, so the ADR 0016 R6 repeat pass is unchanged; a fresh output folder gives the same bytes as before.
  Test `ktx_pack::tests::a_later_build_keeps_the_earlier_missions_textures` (33 asset-pack tests pass, clippy `-D warnings` and rustfmt clean).
  README and `tooling/index.md` updated. Swamp's `nightsky` entries come back when swamp is next built (its own task, T-235).
- **Item 1 PASS.** `asset-pack build --mission world_4 --mission Islands --mission world_5 --mission iceland` (KTX 4.4.2): `PASS asset-pack: 143 assets ...
0 missing; 104 TSStatic objects match the content pack` (`work/t-234-pack.log`). The manifest now has 54 entries including all seven
  `sky_redsky.json` textures, `lavadetail` (KTX2), `sand2`, `rock` (KTX2), `hotrock`, `lavapool` (WebP fallbacks). Lightmap:
  `asset-pack lighting --input work/t-229/world_4/world_4_51a985f8.ml --out work/converted/data/terrains/world_4_light.webp` is `cmp`-identical to
  T-229's webp; decoded to `.rgb5551` it is `cmp`-identical to the original's memory dump `work/t-229/world_4/original-terrain.rgb5551`
  (524288 bytes): **item 4 PASS**. `sim-derive derive --map world_4` PASS (1 shape, 10 hull planes equal, 65536 heights equal, `work/t-234/derive.log`);
  `fixtures --map world_4 --ticks 4000 --sim-wasm` PASS (peers agree, 14 tamper cases, `work/t-234/world_4-fixtures`, wasm copy `work/t-234/botzin_sim.wasm`);
  `botzin-validate check` VALID ticks=4000 on peer0, peer1 and the pristine case, INVALID tick 3180 on `one-input-changed`.
- **Item 3 PASS.** `cargo test -p botzin-sim --test world_4 -- --ignored`: 10/10 (new `packages/sim/tests/world_4.rs`): heights over the 55 x 59 vertices of the
  mission area (`M:11`); the four `emptySquares` runs (19 squares, all outside the mission area); ray casts; the two lava blocks re-read from the `.mis`
  (surfaces 192 and 261.504, `removeWetEdges 0/1`, no `Trigger`); `raiseLevelAmount` pin (the only `raiseLevelAmount` in any mission is `world_4.mis:544`; every
  script reader of it and of `raiseLevelMinTime` lies inside `updateCataclism`, whose first statement returns on `useCataclism == 0`; `missionList.cs:41` sets 0;
  the content has no raise field); the spheres (16, two `spawnpoint_9` in `Magma_2`'s rectangle: no point of any sphere is submerged in either block for the bot box,
  and the rectangle test alone does hit, so the mask is what spares them, T-227); the 12 `ironbridge` statics with 9 non-uniform scales (hull centroid in the
  world equals position + rotation of the scaled centroid, worked independently, Torque's transposed quaternion matrix `QuatF::setMatrix`); lava damage
  (a bot in the `Magma_2` crater and a bot under `Magma_1`'s surface at a mask-accepted point die with damage type `Lava`, environment, no source, score -2, from
  `liquid.rs` `setDamageDt` 200 per 50 ms, `player.cs:1388`, `shapeBase.cs:36`; a bot on a `spawnpoint_9` sphere is not in liquid and stays alive); 64 seeds start deterministically
  out of both blocks; 4000 ticks (13 explosions) replay with a rollback every tick twice. clippy `-D warnings` (test target) and rustfmt clean.
- **Not done (phase B, after T-233):** item 2 (the e2e `map-world_4` mode: `e2e/run.ts` already lists `map-world_5` from T-233; add `map-world_4` after it lands), item 5
  (`map-environment.test.ts` loop; `world_4` environment values: sky `redsky` fog `.65 .337 0`, volume 1 `20 190 197`, `lavadetail`, `UseDepthMask 0`, lava filter), the
  `world_4_derives_and_its_replays_validate` unit test in `tooling/sim-derive/src/tests.rs` (statics shape `scene/ironbridge.dts`), item 6 (frames).
  `work/t-229/world_4/frames/` has three frames (`bridges-lava`, `crater-rim`, `under-lava`), not four.
- **Files:** `tooling/asset-pack/src/ktx_pack.rs`, `tooling/asset-pack/README.md`, `tooling/index.md`, `packages/sim/tests/world_4.rs` (new), this task file; under `work/` (git-ignored): `t-234-pack.log`, `t-234-world_4.rgb5551`, `t-234/`, `converted/` (pack output, `world_4_light.webp`).

### Attempt 1, phase B (re-analyst, 2026-11-12): items 2 and 5 PASS, sim-derive unit test PASS; item 6 FAIL on three frames

- **Item 2 PASS.** New mode `map-world_4` (`e2e/run.ts`, `DEV_ONLY` and `groups`, same `mapMatchChecks` as T-232/T-233): `bun run e2e/run.ts --mode map-world_4` under the locks:
  `?map=world_4` ready, 4 bots alive (the first on the second `spawnpoint_9` sphere (63.8, -189.5, 231.5), inside `Magma_2`'s rectangle and alive: the mask spares it), inside the area above 192, first turn starts, killing client 1's bots ends
  the match with team 1 winning, console and page errors empty (`work/t-234/e2e.log`). The first run failed on `dev asset /movies/dirigible4.json answered 404`: `asset-pack` reads `.mv` files
  "directly" but writes no JSON, so `asset-headers movie work/assets/data/movies/dirigible4.mv --out work/converted/data/movies/dirigible4.json` (PASS, 11 keys) was run as for `dirigible7` (T-232).
- **Item 5 PASS.** `map-environment.test.ts` (20 tests): `world_4` joins the "every value is on its line" loop (sky 18, sun 48, fxSunLight 312, first WaterBlock 515, terrain 58) and a `describe('world_4 reads from the content')`: red sky list `sky_redsky.dml`,
  fog `.65 .337 0` at 300/500, volume `20 190 197`, `lavadetail`, four `emptySquares`, `dirigible4`, both lava blocks (names, positions, scales, `removeWetEdges`, `UseDepthMask 0`, `lavapool`), `Magma_2` on line 547, and no raise-level field. Prettier and eslint clean.
- **sim-derive unit test PASS.** `world_4_derives_and_its_replays_validate` (`check_map_derives_and_validates("world_4", "world_4.ter", ["scene/ironbridge.dts"])`): ok (34 s).
- **Item 6 FAIL (not approved).** `work/t-234/capture.ts` (port at the four camera records of `work/t-229/world_4/frames/cameras.md`: there are four frames, `crater-rim`, `masked-rect`, `under-lava`, `bridges-lava`; my phase-A note of three was wrong), 1024x768, `work/t-234/frames/`; masks `work/t-234/make_masks.py extra` (HUD x 1.28, bot box, `extra-masks.json`); scores `work/t-234/score/` (`score.sh`, cells 50 px, bound 13). All eight PNGs viewed.

  | Frame        | Compared | Failing | Verdict | Masks beyond HUD and bot                                                  |
  | ------------ | -------- | ------- | ------- | ------------------------------------------------------------------------- |
  | under-lava   | 161      | 0       | PASS    | animated lava surface seen from below `[600,50,200,100]` (3 cells before) |
  | masked-rect  | 169      | 15      | FAIL    | none                                                                      |
  | crater-rim   | 161      | 61      | FAIL    | animated banner                                                           |
  | bridges-lava | 147      | 58      | FAIL    | blimp (both positions)                                                    |
  - **The lava filter passes.** `under-lava`: the whole frame is red-tinted as the original, bot, terrain and the player-list box included; the only failing cells were the 3 of the lava texture seen from below (masked, question above). The camera under `Magma_1` (z 177.6 < 192) is read as submerged by the port.
  - **`masked-rect` (the camera inside `Magma_2`'s rectangle but outside the accepted block): no tint in either frame, as the mask rule says (T-227 verified in the port).** Its 15 cells: a strip along the lit cliff wall (x 250-400, dL +11..+22) and 3 at the far right ground: the lighter steep faces of T-258 (world_5), not new.
  - **Diagnosis A, far lava (`crater-rim` left band, `bridges-lava` right half, ~100 cells): from pixels.** On `bridges-lava` rows y 340-380, x 800-1000, the port is exactly `(166, 86, 0)` = the sky fog colour `(.65, .337, 0)` x 255 (`world_4.mis:31`, flat: fully fogged); the original is `(254, 120, 29)` (R saturated, varying: lava texture, not fogged to the fog colour). `crater-rim` left band y 300-500: port `(178, 93, 5)`, original `(254, 167, 80)`. The sky above the lava on the right is also ~10 % brighter in the original (`(233,105,25)` vs `(209,96,18)`). `HYPOTHESIS`: the original's distant `Magma_1` surface is not fogged to the sky fog colour (the fluid draws its own colour; `visibleDistance 500`, `fogDistance 300`, lava plane to x/y 1536), while the port fogs it to the full fog colour. Not checked in the binary: next worker, `fluid::Render` fog state around `bin:0x60ab..`, `docs/research/sky-water.md` "fog on shapes and water" (T-105).
  - **Diagnosis B, smoke the original does not show (`bridges-lava`, bottom right and a pink patch at x 330-490, y 335-420).** The port draws a large bright plume near the ground at the bottom right and a pink patch on the horizon; the original shows no smoke in any of the four frames. The `MagmaSmoke` nodes sit at z 70.4-90.6 (`world_4.mis:585-616`), below the terrain (about 200 here) and below `Magma_1` (192); the eye is above both, so `world-emitters.ts` draws them before the water (T-251) and the terrain should depth-hide them. `HYPOTHESIS`: they show because the exact-additive layer (ADR 0022) composites after the scene without the terrain's depth. Left unmasked (it looks like a port defect, not random content). `crater-rim` also shows no volcano plume in the port where the original has a bright cone above the crater: `HYPOTHESIS` same layer or emitter phase; not isolated.
  - `apps/game/src/` was frozen for this phase, so none of A or B was fixed.

- **Review board.** `work/review-t234/manifest.json` (4 items); `botzin-review-board serve ... --port 8797`: `READY`, HTTP 200, stopped. Nothing left running (`pgrep` empty).
- **Proposed follow-ups.** (1) "Distant lava is not fogged to the sky fog colour in the original (world_4 `crater-rim`, `bridges-lava`)"; (2) "World emitter smoke under the terrain or the lava surface is visible in the port (world_4 `bridges-lava`)"; (3) `asset-pack build` writes the `.mv` movie JSON (`dirigible4.json` was a manual step, as `dirigible7`); (4) T-258 gains `masked-rect` cells 28, 49, 70, 90, 91, 111, 112, 132, 152, 153, 173, 174, 186-188.
- **Files changed (phase B):** `apps/game/e2e/run.ts`, `apps/game/src/renderer/map-environment.test.ts`, `tooling/sim-derive/src/tests.rs`, this task file; under `work/` (git-ignored): `t-234/` (capture, masks, scores, e2e log, diag), `review-t234/`, `converted/data/movies/dirigible4.json`.

### T-306 re-score at 800x600 (2026-11-14, worker note, not an attempt)

Port rendered at 800x600 from the T-229 record and bilinear-scaled to 1024x768 (`apps/game/e2e/map-capture.ts`, scaler: `docs/research/original-capture-scaling.md`), `frame-compare cells` with this task's `work/t-234/masks`, real GPU. Run record `work/runs/a161dbf-62edcec343a8a013/t306-world_4.result` (log `work/t-306/rr-world_4.log`; frames `work/t-306/world_4/`).

| Frame        | Compared | Failing |
| ------------ | -------- | ------- |
| crater-rim   | 161      | 119     |
| masked-rect  | 169      | 67      |
| under-lava   | 153      | 153     |
| bridges-lava | 147      | 92      |

### Re-score on the real GPU with sRGB screenshots (T-311 phase 2, 2026-11-14)

`map-capture.ts run world_4` on the RTX 3070 (`nvidia/ampere`), launched with the sRGB output switches, no embedded profile; failing cells per
shot, T-306's real-GPU number in brackets: crater-rim 59 (was 119), masked-rect 0 (67), under-lava 0 (153), bridges-lava 46 (92). Record `work/runs/707daf5-e9fd5fae82a4df80/t311-world_4.result` (frames `work/t-311/maps/world_4/`). Failing cells are the map's own
gaps, not oracle failures.
