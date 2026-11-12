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
- [ ] Match starts and plays to a verdict by `?map=world_4`
- [x] Sim determinism and replay validation tests (the sim-derive unit test waits for phase B)
- [x] Lightmap byte-exact (T-229)
- [ ] Environment unit tests re-read the `.mis`
- [ ] Frame by the cell rule, owner-approved
- T-225 validator (2026-11-11): `?map=` does not start yet: a sky texture is missing from the KTX2 manifest (`work/t-225-val/restart-swamp.log`, `diag.log`).
- T-246 validator (2026-11-11): the lava filter `(1, 0, 0, 0.6)` (`bin:0x484854..0x484873`) is unit-tested only; this map's frame
  check includes a camera under a lava surface.
- T-251 (2026-11-12): the scene pass draws the volcano node between `Magma_1` and `Magma_2` for an eye above 261.504, as
  the original's BSP does; with the exact additive layer on (ADR 0022) it still composites after both blocks. Check the
  crater-rim frame (`work/t-229/world_4/frames/crater-rim.png`) for it, and whether the smoke below `Magma_2`'s surface is
  hidden (`HYPOTHESIS`).

## Questions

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
