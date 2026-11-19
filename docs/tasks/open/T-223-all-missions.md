# T-223: Every mission in `MissionList` plays in the port (all ten maps)

- **Goal:** G1, G2
- **Agent:** orchestrator (children: re-analyst)
- **Oracle:** PASS when every child task below is done (each passes its own oracle), `?map=<stem>` starts a 2 players x 2
  bots match that plays to a verdict on each of the ten stems, the full suites (`work/s-<date>x/run.sh`, copied from
  `work/s-1111e/`) pass on the final tree, and the owner has approved each map's look in `tooling/review-board`.
- **Attempts:** 0/3
- **Depends on:** T-189 (iceland, the recipe), T-197 (iceland re-score, open)

## Objective

Import every remaining mission (`base/missionList.cs`: world_2, world_3, world_4, world_5, swamp, Islands, metalworld_2,
deadcolony) from the original's data, as `world_1` and `iceland` were, so each one loads and plays in the port. Not part of
the MVP or the post-MVP list (owner request, 2026-11-11).

## Inventory

Full tables, field values, datablock sources and asset state per mission: [`research/all-maps.md`](../../research/all-maps.md). Summary (S supported, D data only, N new
code):

| Map          | Terrain                                   | Interiors (DIF)                       | Water                                               | Particles (`ParticleEmitterNode`) | Weather, sky                                                                     | Other new code                                                                                       |
| ------------ | ----------------------------------------- | ------------------------------------- | --------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Islands      | `Islands.ter` (capital I), D              | none                                  | OceanWater, `UseDepthMask 0`, N (T-226)             | none                              | fog volumes 2/3 `300 150 150` rejected by `readSky` (T-204)                      | `KillTrigger` without `damageType` (T-232)                                                           |
| world_5      | D, `detail2` (T-224)                      | none                                  | OceanWater `water_green`, `specularMaskTex` (T-226) | 5 (T-225)                         | `sky_space` D                                                                    | Botzin-only WaterBlock fields (`floodFill`...) `HYPOTHESIS` inert                                    |
| world_4      | D, `lavadetail` (T-224)                   | none                                  | 2 x `Lava`, `removeWetEdges` (T-226, T-227)         | 5 (T-225)                         | `sky_redsky` D                                                                   | the fluid accept mask decides spawn refusal (T-227)                                                  |
| swamp        | D, no `detailTexture`                     | none                                  | OceanWater `water_brown`                            | 4 (T-225)                         | Lightning (T-203), live fog (T-204)                                              | none                                                                                                 |
| world_3      | D                                         | none                                  | OceanWater, all 20 spawns ~145 under the surface    | 10 bubbles (T-225)                | fog volumes 2/3 (T-204)                                                          | two whale `Movie`s with `ambient` thread and `SFX_Whales`; kelp foliage on water (T-236)             |
| metalworld_2 | D, `detail2`                              | 5 (`platform`, `pier`) (T-012, T-228) | OceanWater `water_green`                            | 4 (T-225)                         | 3 live fog volumes (T-204)                                                       | spawns stand on the interiors                                                                        |
| deadcolony   | D, no `emptySquares` (T-224), 5 materials | 8, scaled (T-012, T-228)              | none (water optional, T-224)                        | none                              | 3 cloud layers, flare `BlendMode 2` (T-231), Lightning (T-203), live fog (T-204) | `fxShapeReplicator` x2, one with server collision (T-230)                                            |
| world_2      | **none** (interior-only)                  | `spacemap.dif` (T-012, T-228)         | none                                                | 3 (T-225)                         | `renderBottomTexture 1`, `noRenderBans 1` (T-231)                                | terrain-less map, `PhysicalZone` `gravityMod 0.4`, `station_part1`, `sgUniversalStaticLight` (T-239) |

Every map also needs: its converted assets (`asset-pack --mission`), a `sim-derive` blob (INV-NET-010), the bot water
volume (`match-engine.ts:1167` builds it for `world_1` only; T-224) and its terrain lightmap from the original's `.ml`
cache, none of which exists yet (T-229).

## Children

Shared (one worker at a time on the tooling crates):

| Task                                                        | What                                                                                                                             | Maps                                  |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| [T-224](../done/T-224-content-pipeline-every-mission.md)    | `content-import`, `asset-pack`, `sim-derive`, dev routes and the environment reader take every mission stem with no per-map code | all                                   |
| [T-225](../done/T-225-particle-emitter-nodes.md)            | `ParticleEmitterNode` world emitters from `chimneyfire.cs` datablocks                                                            | world_2, 3, 4, 5, swamp, metalworld_2 |
| [T-226](../done/T-226-water-blocks-liquid-types.md)         | Several water blocks per map; liquid looks (lava, acid), `UseDepthMask 0`, `surfaceOpacity`, `specularMaskTex`                   | Islands, world_3, 4, 5                |
| [T-227](../done/T-227-fluid-accept-mask.md)                 | The water block's fluid accept mask and `removeWetEdges` in the sim                                                              | world_4 (all water maps)              |
| [T-012](../done/T-012-dif-to-gltf.md)                       | DIF v44 to glTF (resume trigger met)                                                                                             | metalworld_2, deadcolony, world_2     |
| [T-228](../done/T-228-interior-collision-sim.md)            | Interior collision in the sim                                                                                                    | metalworld_2, deadcolony, world_2     |
| [T-229](../done/T-229-terrain-lightmaps-every-map.md)       | Each map's `.ml` lighting cache from the original, decoded byte-exact                                                            | all eight                             |
| [T-230](../done/T-230-fx-shape-replicator.md)               | `fxShapeReplicator` placement, drawing and collision                                                                             | deadcolony                            |
| [T-231](../done/T-231-sky-cloud-layers-flare-blend.md)      | Sky cloud layers, bottom face and no bans; flare `BlendMode 2`                                                                   | deadcolony, world_2                   |
| [T-203](T-203-classic-lightning.md)                         | Lightning                                                                                                                        | swamp, deadcolony                     |
| [T-204](../done/T-204-classic-fog-volumes.md)               | Live fog volumes, volumes 2 and 3 too                                                                                            | seven maps                            |
| [T-244](../done/T-244-fog-volume-consumers.md)              | Fog volumes reach shadows and the statics cull, allocation-free                                                                  | live-volume maps                      |
| [T-245](../done/T-245-sky-ban-encoded-blend.md)             | The sky's fog bans blend on encoded 8-bit values                                                                                 | all (shows on Islands)                |
| [T-246](../done/T-246-underwater-filter-from-binary.md)     | The underwater view filter as the original draws it                                                                              | all water maps                        |
| [T-253](../done/T-253-water-surface-from-below.md)          | The water surface seen from below, shaded as the original draws it                                                               | all water maps                        |
| [T-254](../done/T-254-shadow-fog-wiring-test.md)            | A test pins the projected shadow's raw haze; fog research note current                                                           | live-volume maps                      |
| [T-258](../done/T-258-terrain-wall-shading.md)              | Steep terrain walls shade as the original's                                                                                      | world_5, world_4                      |
| [T-260](../done/T-260-lava-distance-fog.md)                 | Distant lava fogs as the original's                                                                                              | world_4                               |
| [T-261](../done/T-261-world-emitters-depth-and-volcano.md)  | World emitters respect depth; the volcano plume draws                                                                            | world_4                               |
| [T-262](../done/T-262-asset-pack-movie-json.md)             | asset-pack writes each mission's movie JSON                                                                                      | all with a Movie                      |
| [T-263](../done/T-263-world4-sky-brightness.md)             | world_4's sky as bright as the original's                                                                                        | world_4                               |
| [T-264](../done/T-264-interiors-replicas-reach-the-app.md)  | Interiors and replicated shapes reach the browser app                                                                            | metalworld_2, deadcolony, world_2     |
| [T-265](../done/T-265-sim-derive-tests-report-skips.md)     | sim-derive's real-original tests report a skip                                                                                   | all                                   |
| [T-266](../done/T-266-emitters-below-water-hidden.md)       | World emitters below their water surface hidden as the original                                                                  | world_5, swamp, metalworld_2          |
| [T-267](T-267-bone-static-edge-t089.md)                     | The bone static's edge at the T-089 camera                                                                                       | world_1                               |
| [T-268](T-268-e2e-dev-cache-cleanup.md)                     | e2e dev caches swept at start, template swapped atomically                                                                       | all (harness)                         |
| [T-269](T-269-shadow-warmup-visible-holder.md)              | Shadow warm-up waits for a visible holder                                                                                        | all                                   |
| [T-270](../done/T-270-interior-lighting-ml.md)              | Interiors lit from the `.ml` interior chunks                                                                                     | metalworld_2, deadcolony, world_2     |
| [T-271](../done/T-271-capture-records-bot-heading.md)       | Port captures set the bot's heading from the records                                                                             | all (captures)                        |
| [T-272](../done/T-272-water-haze-near-volume-top.md)        | Water haze near the camera just above a live volume                                                                              | swamp                                 |
| [T-273](T-273-swamp-sky-brightness.md)                      | swamp's sky as bright as the original's                                                                                          | swamp                                 |
| [T-274](../done/T-274-e2e-inspector-and-loop-regression.md) | e2e inspector and real-time-loop checks pass again                                                                               | all                                   |
| [T-275](../done/T-275-world4-smoke-visibility.md)           | world_4's smoke and fog show as in the original                                                                                  | world_4                               |
| [T-276](../done/T-276-swamp-fog.md)                         | swamp's fog as the original's                                                                                                    | swamp                                 |
| [T-277](T-277-metalworld2-inside-acid.md)                   | metalworld_2's view under the acid                                                                                               | metalworld_2                          |
| [T-278](T-278-loop-check-margin.md)                         | The real-time loop check passes with a robust margin                                                                             | all                                   |
| [T-279](T-279-world4-far-lava-horizon-glow.md)              | world_4's far lava and horizon glow                                                                                              | world_4                               |
| [T-280](T-280-world4-lower-right-effect.md)                 | world_4 bridges-lava's extra lower-right effect                                                                                  | world_4                               |
| [T-281](T-281-harness-enforces-caps-and-cleanup.md)         | Browser harnesses time out, run in the slice and clean up after themselves                                                       | all (harness)                         |
| [T-282](T-282-e2e-harness-real-gpu.md)                      | The e2e harness renders on the real GPU                                                                                          | all                                   |
| [T-303](T-303-restart-first-start-counter-step.md)          | Restart check's first-start counter step (item culling)                                                                          | all (harness)                         |
| [T-306](../done/T-306-map-captures-at-800.md)               | Map frames compared at the original's 800x600 render size                                                                        | all eight                             |
| [T-309](../done/T-309-underwater-capture-regression.md)     | world_3 and world_4 under-lava frames regressed since T-236                                                                      | world_3, world_4                      |
| [T-310](T-310-real-gpu-underwater-red.md)                   | Under-fluid views on the real GPU match the original's colour                                                                    | world_3, world_4, all water maps      |
| [T-311](../done/T-311-captures-in-srgb.md)                  | Port captures are raw sRGB, like the original's                                                                                  | all (captures)                        |
| [T-312](T-312-refusal-window-off-owner-display.md)          | The WebGPU refusal check never opens on the owner's display                                                                      | all (harness)                         |
| [T-313](T-313-real-gpu-label-checks.md)                     | Label checks pass on the real GPU                                                                                                | all (harness)                         |
| [T-314](../done/T-314-allocation-check-real-gpu.md)         | The allocation check passes at real-GPU frame rates                                                                              | all (harness)                         |
| [T-315](T-315-vram-errors-parallel-bots.md)                 | No GPU memory errors with two bots under parallel jobs                                                                           | all (harness)                         |
| [T-316](T-316-capture-independent-of-history.md)            | A read-back capture does not depend on frame history                                                                             | all (harness)                         |
| [T-307](T-307-classic-real-gpu-blue.md)                     | Classic rows 4 and 7 pass on the real GPU                                                                                        | all (Classic)                         |
| [T-284](T-284-world-3-whale-lighting.md)                    | Whales lit and fogged as the original                                                                                            | world_3                               |
| [T-285](T-285-world-3-kelp-placement.md)                    | Kelp where the original's is                                                                                                     | world_3                               |
| [T-286](T-286-world-3-far-water-from-below.md)              | Far water surface from below                                                                                                     | world_3                               |
| [T-287](T-287-deadcolony-interior-haze.md)                  | Interior haze with the eye inside the box                                                                                        | deadcolony                            |
| [T-288](../done/T-288-deadcolony-bot-dark-on-interior.md)   | Bot on an interior lit as the original                                                                                           | deadcolony                            |
| [T-289](T-289-deadcolony-upper-band.md)                     | Upper sky band at rocks-terrain and bda-spawn                                                                                    | deadcolony                            |
| [T-291](T-291-recapture-under-hud-wind.md)                  | Port frames re-captured under the HUD wind                                                                                       | world_5, swamp                        |
| [T-294](T-294-world-3-wind-record.md)                       | world_3 in the HUD-read wind table                                                                                               | world_3                               |
| [T-295](T-295-actor-detail-by-size.md)                      | Actor detail by projected size                                                                                                   | world_3, all                          |
| [T-248](T-248-particle-datablock-quantisation.md)           | Particle datablock values quantised as the client holds them                                                                     | emitter maps                          |
| [T-249](../done/T-249-translucent-order-allocation-free.md) | Translucent order allocation-free                                                                                                | emitter maps with water               |
| [T-250](T-250-restart-oracle-map-parameter.md)              | Restart and allocation checks on any map                                                                                         | emitter maps                          |
| [T-251](../done/T-251-translucent-draw-order-binary.md)     | Translucent draw order from the binary                                                                                           | world_4, swamp, metalworld_2          |

Per map, in order of how few new features each needs (one or two maps at a time, owner 2026-11-11):

| Order | Task                                  | Map            | Needs                                           |
| ----- | ------------------------------------- | -------------- | ----------------------------------------------- |
| 1     | [T-232](../done/T-232-map-islands.md) | `Islands`      | T-224, T-226, T-204, T-229, T-244, T-245, T-246 |
| 2     | [T-233](../done/T-233-map-world-5.md) | `world_5`      | T-224, T-225, T-226, T-229                      |
| 3     | [T-234](T-234-map-world-4.md)         | `world_4`      | T-224, T-225, T-226, T-227, T-229               |
| 4     | [T-235](T-235-map-swamp.md)           | `swamp`        | T-224, T-225, T-203, T-204, T-229               |
| 5     | [T-236](T-236-map-world-3.md)         | `world_3`      | T-224, T-225, T-226, T-204, T-229               |
| 6     | [T-237](T-237-map-metalworld-2.md)    | `metalworld_2` | T-012, T-228, T-225, T-204, T-229               |
| 7     | [T-238](T-238-map-deadcolony.md)      | `deadcolony`   | T-012, T-228, T-230, T-231, T-203, T-204, T-229 |
| 8     | [T-239](T-239-map-world-2.md)         | `world_2`      | T-012, T-228, T-231, T-225                      |

## Child oracle (every map task)

1. `asset-pack --mission <stem>` builds the map's pack.
2. `?map=<stem>` starts a 2 players x 2 bots match (e2e scenario) that plays to a verdict.
3. The sim runs headless on the map with deterministic hashes (Rust test: starts over 64 seeds, a 4000-tick match with
   shots replayed with a rollback every tick, twice), and `sim-derive derive --map <stem>` blobs validate both peers' replays.
4. The terrain lightmap is byte-exact against the original's (T-229).
5. Environment values match the mission file: unit tests that re-read `<stem>.mis` for every value the port uses.
6. A Classic frame per map, scored by the cell rule (`architecture/validation.md`) against a synced frame of the
   original, and approved by the owner in `tooling/review-board`.

## Notes / evidence

- **Opus validator (owner, 2026-11-11):** every child task ends with an independent check by the Opus `re-architect`
  agent, which re-runs the task's oracle and the cited evidence and appends a "Validation" entry to the task's Attempt
  log. A task counts as done only on its PASS; a FAIL sends it back to the worker.

- Recipe: `research/second-map.md` and T-190 to T-196, T-198 to T-200 (`tasks/done/`).
- Workers: Sonnet `re-analyst` (Codex out of credits); one or two maps at a time (owner 2026-11-11); at most three
  workers, each started only while `MemAvailable` is 8 GB or more.
- Captures of the original (lightmap caches, frames) need the owner's approval and run under `flock work/.proton.lock`.

## Questions

- **2026-11-16 owner (third owner review 2026-11-16 (`work/review-2026-11-16-third/review-result.json`, real-GPU 800x600, served remotely)):** approved all four items: T-301 moved frames, T-324 bot shadow, deadcolony after T-301 and T-324, world_3 after T-285. No golden moved.

- 2026-11-11: may the orchestrator launch the original under Proton (`flock work/.proton.lock`) to load each of the eight
  missions once, for the `.ml` lightmap caches (T-229) and synced frames (T-211 style)?
  **Answer (owner, 2026-11-11):** yes, all eight maps: one launch per map, muted, under `work/.proton.lock`, keeping the
  `.ml` cache and taking the synced frame snapshots in the same run, as each map's turn comes.

## Attempt log

### 2026-11-12 orchestrator: owner accepts the capture calibrations

Owner review (`work/review-1112-calib/review-result.json`, one item, three before/after pairs): "yes, all three are fair
comparisons": the HUD-read wind (T-275, `work/t-275/wind.json`), world_3's fitted whale movie time (T-236) and the
fitted water wave phase (T-253). They stay capture inputs only, never port constants. The owner added: the port's bot
faces the wrong way against the original; "the goal is to always control the port to match original instead" (T-271,
raised). The review host on `server` was restored (Caddyfile from `Caddyfile.bak-2026-11-12-calib`, container and files
removed; calibre answers 200).
