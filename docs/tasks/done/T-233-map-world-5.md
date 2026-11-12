# T-233: The port plays `world_5` (Metal World)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `world_5`: (1) `asset-pack --mission world_5` builds; (2) `?map=world_5` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map world_5` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `world_5.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 1/3
- **Depends on:** T-224, T-225, T-226, T-229, T-244 (frame check)

## Objective

`?map=world_5` loads `world_5.mis` with everything the map owns taken from the original's data, each value cited, and plays
a full match. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md), section `world_5`.

## Map-specific work

- `sky_space.dml`; Sun elevation 170 (check the sun direction and flare past 90 degrees against the code).
- Terrain `detail2`, `metalplates2`; 19 `TSStatic` (ironbridge, pipe1, reserv; scales 1 to 4, collision with scale).
- `WaterBlock(Acid)` `world_5.mis:530-567`: `OceanWater` with `water_green`, `specularMaskTex`, viscosity 15, and the
  Botzin-only fields `extent`, `floodFill`, `params0-3`, `seedPoints`, `textureSize` (registered in the binary, absent in
  stock; find what reads them before calling them inert).
- `Trigger(killertrigger)` `AcidWater` whose top (43) is above the surface (33.73).
- 5 `ParticleEmitterNode` (`AcidSmoke`, `swampSmoke`; T-225); 8 `AudioEmitter`.

- T-204 carry (2026-11-11): the fog-volume frame check against `work/t-229/world_5/frames/*.png` waits for this map to load; the haze is ported (`world-fog-volumes.ts`).

## Done when

- [x] Pack builds; content and sim-derive blob for `world_5`
- [x] Match starts and plays to a verdict by `?map=world_5`
- [x] Sim determinism and replay validation tests
- [x] Lightmap byte-exact (T-229)
- [x] Environment unit tests re-read the `.mis`
- [ ] Frame by the cell rule, owner-approved, including the fog-volume check (T-204 carry; after T-244)

## Questions

- **Owner, 2026-11-12 (review-board `work/review-1112-owner/review-result.json`):** `world_5-bridge-near` approve; `world_5-south-far` approve; `world_5-west-wide` approve; `world_5-north-spawn` approve. Item 6 approved (the smoke and blimp/banner masks included); the bridge-near smoke cells stay T-266's.

- 2026-11-12 (re-analyst, attempt 1): frames `south-far` and `west-wide` pass the cell rule only with large random-content masks (smoke plumes, blimp at both positions, animated banner; 109 and 118 of 336 cells compared). Are the plume rectangles acceptable, or should the emitters be seeded to the original's particle state? Mask list in `work/t-233/extra-masks.json`; review board `work/review-t233/manifest.json`.

## Notes

- Proposed follow-up (not filed): "Terrain wall shading differs from the original on world_5 (bridge-near cells 150, 151, 160-163, 203, 205; north-spawn 160, 185)".

## Attempt log

### Attempt 1 (re-analyst, 2026-11-11): items 1-5 PASS, item 6 FAIL on two frames (10 cells), not yet reviewed

- **Item 1 PASS.** `asset-pack build --mission Islands --mission iceland --mission world_5`: `PASS asset-pack: 128 assets ... 0 missing; 92 TSStatic objects match the content pack` (`work/t-233-pack.log`; the content already carried `world_5` from T-224). `dirigible5.json` by `asset-headers movie` (PASS, 11 keys). `sim-derive derive --map world_5`: PASS (3 shapes, 65536 heights equal, 46 hull planes equal); `fixtures --map world_5 --ticks 4000 --sim-wasm`: PASS (peers agree, 14 tamper cases, `work/t-233/world_5-fixtures`); `botzin-validate check --native`: VALID ticks=4000 on peer0, peer1, pristine; INVALID tick 3180 on `one-input-changed` (`work/t-233/derive.log`). Unit: `world_5_derives_and_its_replays_validate` ok (`tooling/sim-derive/src/tests.rs`: the Islands body became `check_map_derives_and_validates`, Islands test unchanged in behaviour).
- **Item 2 PASS.** `bun run e2e/run.ts --mode map-world_5` (new mode in `e2e/run.ts`, same `mapMatchChecks`): 6/6 ok: 4 bots alive inside the area above surface 33.73, first turn starts, killing client 1's bots ends with winner team 1, empty console (`work/t-233/e2e.log`). Islands mode untouched.
- **Item 3 PASS.** `packages/sim/tests/world_5.rs`, `cargo test -p botzin-sim --test world_5 -- --ignored`: 9/9. Heights over 53 x 59 vertices, the four empty-square runs (19 holes), ray casts, kill volume AcidWater (top 43 > surface 33.7313, covers the area) and water re-read from `world_5.mis:530-575`, a bot below 43 dies with `AcidWater`, no killer, -2 (`game.cs:902`, `:979`), 14 spawns, 19 statics with scale: for each static the segment through its scaled hull centroid gives the same fraction as the unit-scale object (`convolveInverse(mObjScale)`) and, for unrotated ones, the unit hit scaled and placed; 64 seeds deterministic; 4000 ticks, 10 explosions, rollback every tick, twice. clippy `-D warnings` clean on `botzin-sim` and `botzin-sim-derive` all targets, rustfmt applied (a stray `cargo fmt` did not change files of others; `fluid_mask.rs` is T-255's).
- **Item 4 PASS.** `asset-pack lighting` on `work/t-229/world_5/world_5_56f82ba.ml`: the webp is `cmp`-identical to T-229's (`work/converted/data/terrains/world_5_light.webp`), and the `.rgb5551` decode is `cmp`-identical to the memory dump `original-terrain.rgb5551` (524288 bytes).
- **Item 5 PASS.** `map-environment.test.ts` 16 pass: `world_5` joins the "every value on its line" loop (sky 17, sun 47, terrain 57, water 530; no fxSunLight, asserted absent) plus a content test (space sky, fog volume `300 0 5` only, flare undefined, OceanWater `Acid`, `specularMaskTex water_green`, detail2, dirigible5, none of the Botzin-only fields held).
  - **Sun at elevation 170.** Stock `Sun` (`vendor/Torque-Marble-Blast-Gold/engine/terrain/sun.cc:95-99`) clamps the elevation to -360..360 (no 90 clamp) and `getVectorFromAngles` (`math/mathUtils.cc:112-128`, rows of `m_matF_set_euler_C` `math/mMath_C.cc:203-227`) gives (cos P sin A, cos P cos A, sin P); the light is its negative = (0.844, 0.507, -0.174) for 59/170: the sun is 10 degrees above the horizon on the far side (azimuth 239). The port's `sunDirectionFromAngles` equals this (pinned by an independent matrix computation in the test). The mission's `direction "0.57735 0.57735 -0.57735"` is read by no registered field (`world-lighting.md`). Data check, `work/t-233/direction-shadow.py` (N.L plus heightfield shadows against the original's lumels): the formula's side, azimuth ~239, correlates 0.58; folding the elevation to 10 at az 59 gives -0.12, clamping to 90 gives 0.11; the sweep's best is az 240 (0.78 at el 50, 0.66 at el 35), so the azimuth side is confirmed and the elevation is not resolved by this crude shadow model (`HYPOTHESIS` that Botzin keeps stock's no-clamp; its code at `bin:0x612cc0` was not decompiled). No flare: world_5 has no `fxSunLight`.
  - **Botzin-only water fields.** `extent`, `floodFill`, `params0-3`, `seedPoints`, `textureSize` are NOT registered in the binary (task text said they were): the `WaterBlock` field table is at `bin:0x7476xx` (`specularMaskTex` `0x7476c0` referenced from `0x6281d5`, `envMapUnderTexture` `0x7476e8` from `0x6281a4`, `removeWetEdges` `0x747584` from `0x628427`); each of the five names occurs only as five unreferenced copies inside script string tables (`file 0x392322..0x3923bb`, `0x39c28e`, `0x3a0cdd`, `0x3a8a81`, `0x3bf7d4`; the copy at `0x3bf740` carries world_5's own values `100 100 10`, `-390.4 39.2 -7`), no pointer to any exists, and no script reads them (`grep` of `work/scripts/decompiled` finds them only in `.mis` files; `.extent` hits are GUI controls). So they are dynamic fields on the object, read by nothing; with `fluid::SetInfo` (`bin:0x60a410`) taking none of them (T-227) they are inert.
- **Item 6 FAIL (not approved).** `work/t-233/capture.ts` at the four records (1024x768), masks `make_masks.py extra` (HUD, bot box, `extra-masks.json`). Frames viewed in pairs. Scores (`frame-compare cells --cell 50 --bound 13`, `work/t-233/score/<name>.txt`, heat maps, masked views):

  | Frame       | Compared | Failing | Verdict |
  | ----------- | -------- | ------- | ------- |
  | bridge-near | 161      | 8       | FAIL    |
  | south-far   | 109      | 0       | PASS    |
  | west-wide   | 118      | 0       | PASS    |
  | north-spawn | 129      | 2       | FAIL    |

  Without the extra masks: 8 / 39 / 37 / 23 failing cells; the extra ones are random or animated content: acid/swamp smoke plumes (5 `ParticleEmitterNode`s, random particles; masks cover the plume in either frame), the blimp (masked at its port and its original position: the two clocks are not synced), the `outdoorflash` banners (animated frame: the original shows its frame/scan state, the port the logo). These masks hide much of the left/right horizon of south-far, west-wide and north-spawn; see Questions.
  - **Failing cells, bridge-near** (150, 151, 160-163 at y 350; 203, 205 at y 450): the far mesas' lower faces are lighter in the port, rising toward the base (x 700-850: port minus original +8,+8,+10 at y 330, +24,+29,+39 at y 396; original flat). **Not fog (T-204 check):** the ray at (780,396) hits the terrain at 175 units, z 64.7 (heightfield march, camera z 68.29): the distance haze is 0 (fog distance 400), `?fogstart=500` gives byte-identical pixels (`work/t-233/frames-nofog/`), and the fog-volume term is 0 because deltaZ -3.6 stays inside the gap band above the 0..5 volume (`volumeHaze`, `bin:0x5df920`). The volume `300 0 5` lies at z 0-5, below every visible solid except the pit floor: in none of the four frames can it contribute. `HYPOTHESIS` for the cause: terrain wall shading (layer alpha or detail blend interpolated over the steep faces; `north-spawn` cell 160 has the opposite sign, -15, on a different wall); not investigated further.
  - **north-spawn** 160 (650,350) -15, 185 (850,400) +10: wall shading, as above.
  - Statics' look: the orange pipes are slightly brighter in the port (south-far crop `work/t-233/score/crop-south-left.png`; the cells there sit under the smoke mask). Not scored.

- **Review board.** `work/review-t233/manifest.json` (4 items); started `botzin-review-board serve` on 8798: `READY http://127.0.0.1:8798/`, HTTP 200, stopped. Nothing left running.
- **Concurrency note for the orchestrator.** Sky-band cells did not fail here, so T-245's ban blend was not needed for world_5 (space sky, horizon cells equal). `sky.ts` and `levers.ts` untouched.
- **Files.** Changed: `apps/game/e2e/run.ts`, `apps/game/src/renderer/map-environment.test.ts`, `tooling/sim-derive/src/tests.rs`, this task file, `docs/research/all-maps.md`. Created: `packages/sim/tests/world_5.rs`; under `work/` (git-ignored): `t-233/` (scripts, logs, frames, score, derived, fixtures), `review-t233/`, `t-233-pack.log`, `converted/data/movies/dirigible5.json`, `converted/data/terrains/world_5_light.webp`.

### Validation (re-architect, Opus, 2026-11-12): PASS; one browser re-check after T-279

Scope: `e84b9e9` (diff), the Attempt 1 logs, the four T-233 score/heat frames, the owner's review result. Re-ran headless only:
`cargo test -p botzin-sim --test world_5 --test world_3 --test deadcolony -- --ignored` (world_5 9/9; record
`work/runs/8befc27-45fe11bc15fef4c4/sim-maps.result`), `bun test map-environment.test.ts map-scenery.test.ts` 43 pass
plus eslint on the touched files clean (`bun-maps.result`). No browser, no Proton.

- **Item 1 PASS.** `work/t-233-pack.log` and `derive.log` read; `world_5_derives_and_its_replays_validate` is the Islands
  body factored into `check_map_derives_and_validates` with the Islands shape list kept literally (no loosening).
  `tooling/asset-pack/src/lighting.rs` in the same commit is T-255's change and tightens its test (skip becomes ignore plus
  "all nine required").
- **Item 2 PASS** on `work/t-233/e2e.log` (6/6, written before `6a7bf26` changed `e2e/map-match.ts`; the world_5 clause
  `z > surface` is unchanged by that edit). Re-run in the batch suite after T-279 (below).
- **Item 3 PASS.** Re-run 9/9 on the current key; the replay test runs 4000 ticks (`TICKS`), no early return on missing data.
- **Item 4 PASS** (cmp-identical webp and rgb5551, log read).
- **Item 5 PASS.** Spot checks: stock `sun.cc` clamps elevation to -360..360 only (`vendor/Torque-Marble-Blast-Gold/engine/terrain/sun.cc:95-96`), as cited;
  the Botzin-only water fields: `specularMaskTex` has one copy at file `0x346ac0` (VA `0x7476c0`) with exactly one pointer
  to it in the binary, while every copy of `floodFill` (`0x392322`, `0x39c28e`, `0x3a0cdd`, `0x3a8a81`, `0x3bf7d4`) and
  `seedPoints` has zero pointers (checked on `work/unpacked/botzin.patch.exe`). "Inert" holds. Elevation 170 without clamp
  stays labelled `HYPOTHESIS` (Botzin's `bin:0x612cc0` not decompiled); acceptable, flagged in the test.
- **Item 6 PASS (owner).** Owner approved all four frames on 2026-11-12 (`work/review-1112-owner/review-result.json`), with
  the smoke, blimp and banner masks (random content under cell rule 2). By the cell rule alone `bridge-near` (8) and
  `north-spawn` (2) still fail; T-258 traced the bridge-near cells (and north-spawn 185) to the swamp smoke plumes
  drawn under the water (T-266, done), not terrain, and the owner assigned them to T-266. Fog-volume carry (T-204):
  argued from the volume's height (z 0-5, never in view) and `?fogstart=500` byte-identical; accepted.
- **Calibrations:** none of this task's capture inputs (wind) are in game code (grep of the diff).
- **Browser check for the orchestrator (after T-279 lands):** `e2e/run.ts --mode map-world_5`, and one re-score of
  `bridge-near`/`north-spawn` with T-233's masks to confirm that T-266 cleared those cells. A FAIL there reopens item 6;
  the frames I scored predate T-266, T-270 and T-279. The `world_1`/`iceland` suites still wait on the orchestrator.

### 2026-11-12 orchestrator: closed

Opus validator PASS (entry above); the browser check it asked for after T-279 passes: `e2e/run.ts --mode map-world_5`
PASS game e2e (run record `work/runs/180fc2f-8935822206a4f472/e2e-map-world_5.result`). Item 6 passes on the owner's approval of all four frames. The
residual cells on `bridge-near` and `north-spawn` come from the random per-turn wind (T-266 refuted the hiding rule);
re-capturing them under the HUD wind is filed as T-291. Moved to `done/`.
