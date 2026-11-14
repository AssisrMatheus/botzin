# T-237: The port plays `metalworld_2` (Metal World v2)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `metalworld_2`: (1) `asset-pack --mission metalworld_2` builds; (2) `?map=metalworld_2` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map metalworld_2` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `metalworld_2.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 1/3
- **Depends on:** T-012, T-228, T-225, T-204, T-229

## Objective

`?map=metalworld_2` loads `metalworld_2.mis` with everything the map owns taken from the original's data, each value cited, and plays
a full match. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md), section `metalworld_2`.

## Map-specific work

- 5 `InteriorInstance`: `platform.dif` x3, `pier.dif` x2 (`metalworld_2.mis:563-595`). The spawns (z 39 to 64) stand on
  them; the terrain tops at 18.25 and the kill box at 35.2, so the map is not playable without T-228.
- Three live fog volumes `100 0 20`, `200 20 40`, `100 40 60` (T-204); `sky_greenclouds.dml`; terrain `detail2`.
- 4 `ParticleEmitterNode` named `acidsmoke_N` that use `swampSmoke` datablocks (T-225); `AcidWater` kill trigger.

## Done when

- [x] Pack builds; content and sim-derive blob for `metalworld_2`
- [x] Match starts and plays to a verdict by `?map=metalworld_2`
- [x] Sim determinism and replay validation tests
- [x] Lightmap byte-exact (T-229)
- [x] Environment unit tests re-read the `.mis`
- [ ] Frame by the cell rule, owner-approved
- T-228 validator (2026-11-12): the shell's shape blob (`apps/game/src/match/shape-blob.ts`) does not yet carry a map's
  interior `.dif` keys, so `?map=` cannot hand the sim its interiors; add them generically before the e2e item. Render
  side: the `.glb` from `tooling/dif-to-gltf` (T-012) still has to reach the asset pack and the renderer.

## Questions

- **Owner, 2026-11-12 (review-board `work/review-1112-owner/review-result.json`):** `metalworld_2-platform-pier` reject ("Missing some tint on the floor, not sure where it's from (texture, lightmap, point light, sun)"); `metalworld_2-platform-far` reject ("Same missing tint as before"); `metalworld_2-inside-acid` reject ("Not sure what effect this is"); `metalworld_2-dirigible-sky` approve ("Might just be a smoke or fog that is rendered on a different place over time?"). The deck tint is T-270; inside-acid's effect is T-277.

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12): items 1-5 PASS; item 6 FAIL (not approved), causes classified

- **Item 1 PASS.** `asset-pack build --mission metalworld_2 --ktx /home/assisr/.local/opt/ktx-4.4.2/bin/ktx` (`work/t-237/pack.log`): `PASS asset-pack: 103 assets ... 0 waiting, 1 absent, 0 missing; 34 TSStatic objects match`; `platform.dif` and `pier.dif` converted (verify 0 failed), `dirigible5.json` written, `sky_greenclouds` manifest. sim-derive: `derive --map metalworld_2` PASS (2 interiors, 3051 hull polygons equal, `work/t-237/derive.log`); `fixtures --ticks 4000 --sim-wasm` PASS (peers agree, 14 tamper cases); `botzin-validate` VALID ticks=4000 on peer0, peer1, pristine, INVALID tick 3180 on `one-input-changed`; T-228's `interior_tests::metalworld_2_derives_and_its_replays_validate` re-run: ok. No `tests.rs` hunk was needed (that test already exists, interiors, no statics).
- **Item 4 PASS.** `asset-pack lighting --input work/t-229/metalworld_2/metalworld_2_d9ae051.ml` writes `work/converted/data/terrains/metalworld_2_light.webp` `cmp`-identical to T-229's webp; its `.rgb5551` is `cmp`-identical to the original's memory dump `work/t-229/metalworld_2/original-terrain.rgb5551`. The dev server serves it by the same route as every map.
- **Item 3 PASS.** New `packages/sim/tests/metalworld_2.rs`, `cargo test -p botzin-sim --test metalworld_2 -- --ignored`: 8/8: terrain and area re-read from the `.mis`; 5 `InteriorInstance` placements (3 platform, 2 pier) equal the mission; 14 spawns re-read, each cast meets an interior above the terrain and above the kill top 35.2; `Acid` water (surface 33.7313) and `killertrigger` (`AcidWater`, top 35.2019, above the surface, covers the area and the water rectangle) re-read, a bot below 35.2 dies with `AcidWater`, environment, no source, -2, the bot on its deck lives; three fog volumes `100 0 20`, `200 20 40`, `100 40 60` (colour = fogColor, no storm, no fourth) re-read from `Sky`; 64 seeds start deterministically on a deck, out of the kill volume and the water (the cast starts at the bot: a cast from 10 above hits a gantry roof on some seeds); 4000 ticks (14 explosions) replay with a rollback every tick twice. clippy `-D warnings` on the test targets and rustfmt clean.
- **Item 2 PASS.** `e2e/run.ts` mode `map-metalworld_2` (`DEV_ONLY` and `groups`, `mapMatchChecks('metalworld_2')`): ready, 4 bots alive on decks (z 36.95 to 57.15, above the surface), first turn, kill client 1's bots gives team 1 the win, console and page errors empty (`work/t-237/e2e.log`).
- **Item 5 PASS.** `map-environment.test.ts` 27 tests: `metalworld_2` joins the line loop (sky 17, sun 47, no fxSunLight, water 297, terrain 57) and a `describe('metalworld_2 reads from the content (T-237)')`: green sky, three fog volumes with percentage 1, no flare, `detail2`, `dirigible5` pivot, `Acid` water, two `outdoorflash` statics, fog volume lines 34-36, pivot line 498, `outdoor_1` line 282. (Found: the test's `block` helper ends at a two-space `};`, so nested blocks keep the last child's fields; I read nested lines directly.)
- **Item 6 FAIL, not approved.** `work/t-237/capture.ts` (port at the four records of `work/t-229/metalworld_2/frames/cameras.md`, yaw = the spot heading, T-271 not applied: the bot is masked), `make_masks.py` (HUD x 1.28, bot box, extra masks), `score.sh` (50 px cells, bound 13). All eight PNGs viewed. Masks beyond HUD and bot, each justified: `platform-pier` `[880,236,144,140]` and `platform-far` `[215,45,540,330]`, the animated Greenland hologram sign (`outdoorflash` `StaticShape`, its clip phase differs: the original draws the arms black, the port faded; as T-233/T-234's banner). No cloud mask (see below).

  | Frame         | Compared | Failing | Causes                                                                                                                                                                                                                       |
  | ------------- | -------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | platform-pier | 159      | 52      | deck rows y>=400 (cells 170-253, +9..+40): interior lightmaps, T-270; pier gantry cells 139, 160 (-14, -27): interior, T-270; right band x800-1000 y300-450 (+18..+42) and sky cells 75, 97, 131 (+12): cloud/fog haze phase |
  | platform-far  | 116      | 2       | cell 224 (-10, beside the masked sign) and the deck seam at (600,600) (-14); the deck passes here                                                                                                                            |
  | inside-acid   | 161      | 40      | the acid surface seen from below, x200-550 y50-250 (+13..+27), T-253's water; left x0-300 y300-400 (+13..+19) fogged seabed                                                                                                  |
  | dirigible-sky | 169      | 129     | right half +20..+58 (port pale haze patch), left half -20..-58 (original pale haze and lit far water, port exactly the fog colour (102,179,102)); bottom rows -25..-30: white deck, T-270                                    |
  - **Fog volumes live (three).** The underwater filter, the green volume haze and the sky colour agree in all four frames (sky samples within 3 to 12 of the original); `inside-acid`'s filter, seabed and bot match outside the surface band. Fog volume values are the three of the mission (Rust test and environment test).
  - **The haze is clock-dependent, not a fixed gap.** `work/t-237/exp.ts` reads the same pixels of the `dirigible-sky` camera at different clocks: (900,300) is (102,179,102) at 20 s, then (147,224,147), (140,217,140), (128,205,128), (157,234,157), (119,196,119) at 20.5, 21, 30, 45, 60 s: +-30 on a fixed view. `Cloud::updateCoord` scrolls by `(now - last)/32 * speed` (`sky-cloud-rules.ts`), so the phase depends on the original's first-draw time, which the record's `sim=` does not give; I did not mask it (it covers the sky). `match.capture(sim_ms/1000)` moves the port's animation clock to the record's `sim=` without running the sim (`work/t-237/frames-sync/*.sync.png`), but the canvas read-back draws the interiors dark (shadow state), so I scored only the screenshots. A phase sweep (`work/t-237/sweep.ts`) was too slow (SwiftShader, about 8 min per shot) and was stopped.
  - **Distant fluid not fogged to the fog colour (second map).** `dirigible-sky` left, y 470: port (127,203,127), original (177,251,176); (100,350) port (102,179,102) = fogColor x 255, original (133,209,133). The original's far acid surface is brighter than the fog colour, as the far lava of `world_4` (T-234 diagnosis A). `HYPOTHESIS`: the fluid is not fogged to the sky colour in the original; for T-253 / T-105.
  - **Spawns, `acidsmoke_N`.** No emitter in any of the four frames (`acidsmoke_1` at z -76.8 is below this terrain); no cell of this attempt is an `acidsmoke_N` cell, so T-266's question has no evidence here. `inside-acid` places the bot at z 12.28 inside the kill volume: the port's bot (placed without a tick) keeps rendering; the original needed the `KillTrigger::onEnterTrigger` override.

- **Review board.** `work/review-t237/manifest.json` (4 items); `botzin-review-board serve ... --port 8798`: `READY`, HTTP 200, stopped (`pgrep` empty). Browser session closed.
- **Proposed follow-ups.** (1) far fluid fog (world_4 and metalworld_2); (2) a phase-aligned capture of the sky clouds (first-draw time of the original's clouds from the binary); (3) `match.capture` draws interiors dark (shadow state), a capture-path bug.
- **Files changed:** `apps/game/e2e/run.ts`, `apps/game/src/renderer/map-environment.test.ts`, `packages/sim/tests/metalworld_2.rs` (new), this task file; `work/` (git-ignored): `t-237/`, `review-t237/`, `converted/data/terrains/metalworld_2_light.webp`, pack output.

### T-306 re-score at 800x600 (2026-11-14, worker note, not an attempt)

Port rendered at 800x600 from the T-229 record and bilinear-scaled to 1024x768 (`apps/game/e2e/map-capture.ts`, scaler: `docs/research/original-capture-scaling.md`), `frame-compare cells` with this task's `work/t-237/masks`, real GPU. Run record `work/runs/a161dbf-8cb0c4e2575f2a5f/t306-metalworld_2.result` (log `work/t-306/rr-metalworld_2.log`; frames `work/t-306/metalworld_2/`).

| Frame         | Compared | Failing |
| ------------- | -------- | ------- |
| platform-pier | 159      | 88      |
| platform-far  | 116      | 36      |
| inside-acid   | 161      | 118     |
| dirigible-sky | 169      | 133     |

### Re-score on the real GPU with sRGB screenshots (T-311 phase 2, 2026-11-14)

`map-capture.ts run metalworld_2` on the RTX 3070 (`nvidia/ampere`), launched with the sRGB output switches, no embedded profile; failing cells per
shot, T-306's real-GPU number in brackets: platform-pier 11 (was 88), platform-far 2 (36), inside-acid 40 (118), dirigible-sky 95 (133). Record `work/runs/707daf5-1587b3778c25e2dc/t311-metalworld_2.result` (frames `work/t-311/maps/metalworld_2/`). Failing cells are the map's own
gaps, not oracle failures.
