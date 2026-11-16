# T-235: The port plays `swamp` (the swamp map)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `swamp`: (1) `asset-pack --mission swamp` builds; (2) `?map=swamp` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map swamp` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `swamp.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 1/3
- **Depends on:** T-224, T-225, T-203, T-204, T-229, T-244 (frame check)

## Objective

`?map=swamp` loads `swamp.mis` with everything the map owns taken from the original's data, each value cited, and plays
a full match. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md), section `swamp`.

## Map-specific work

- `sky_nightsky.dml`, Sun elevation 170, live fog volume `15 10 41` (T-204), `Lightning(LightBoltz)` (T-203).
- Terrain with no `detailTexture` field: find the engine default (stock constructor or the binary) and cite it.
- 65 `TSStatic` (tree x27, tombstone2 x19, tombstone1 x10, tomb x9); `water_brown` water; no kill trigger.
- 4 `swampSmoke` `ParticleEmitterNode` below the water surface (T-225: their order against the water).

- T-204 carry (2026-11-11): swamp's frame of the live volume (`15 10 41`) against a capture of the original is deferred to here; the haze is ported and parity-tested (`world-fog-volumes.test.ts`), the maps cannot load yet.

## Done when

- [x] Pack builds; content and sim-derive blob for `swamp`
- [x] Match starts and plays to a verdict by `?map=swamp`
- [x] Sim determinism and replay validation tests
- [x] Lightmap byte-exact (T-229)
- [x] Environment unit tests re-read the `.mis`
- [ ] Frame by the cell rule, owner-approved, including the fog-volume check (T-204 carry; after T-244)
- T-225 validator (2026-11-11): `?map=` does not start yet: a sky texture is missing from the KTX2 manifest (`work/t-225-val/restart-swamp.log`, `diag.log`).
- T-203 (2026-11-12): lightning is ported as presentation (no game effect, `bin:0x501a90`); for this map's frame check: wire
  the target rule to the match (ported and tested, not wired: a strike never ends on a bot yet), and compare the bolt with
  `work/t-229/swamp/frames/shore-tomb.png`, whose dark segments an additive blend cannot make (check `renderObject`
  `bin:0x5046c0` blend state and the empty strike texture `HYPOTHESIS`).

## Questions

- **Owner, 2026-11-12 (review-board `work/review-1112-owner/review-result.json`):** `swamp-shore-tomb` approve ("Thats just fog"); `swamp-smoke-water` reject ("water is broken"); `swamp-east-island` reject ("fog seems different between the two"); `swamp-under-fog` reject ("Original has no smoke inside water, maybe this smoke is in the wrong place?"). smoke-water is T-272; east-island is T-276; under-fog's smoke inside the water is T-266.

- 2026-11-12 (re-analyst, attempt 1, frame check): masks beyond HUD and bot box: `shore-tomb` `blimp-original-position` `[830,268,160,75]` and `east-island` `blimp-port-position` `[245,282,115,50]` (`Movie(dirigible6)` position differs by clock, as T-233/T-234). No other mask. The three failing frames fail on real differences, not masked content (see log). Review board `work/review-t235/manifest.json`. Approve the two blimp masks?

## Notes

- Proposed follow-ups (not filed): (1) "Port water is fogged to the fog colour next to the camera when the eye is just above a live volume's top (swamp `smoke-water`: original brown, port (104,102,125))"; (2) "Original sky is brighter by 15 to 40 at `smoke-water` where the port's sky does not depend on eye height" (T-087 sky bans, `calcAlphas_Heights`); (3) T-266 gets the `swampSmoke` cells: none (see log); (4) T-203's "dark bolt segments" question is closed: the shape is the trajectory aid.

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12): items 1-5 PASS, strike target wired, item 6 FAIL (3 of 4 frames), not approved

- **Item 1 PASS.** `asset-pack build --ktx ~/.local/opt/ktx-4.4.2/bin/ktx --mission swamp --mission world_4 --mission world_5 --mission Islands --mission iceland`: `PASS asset-pack: 164 assets ... 0 missing; 169 TSStatic objects match the content pack` (`work/t-235-pack.log`); it wrote `dirigible6.json` itself (T-264) and the manifest holds the `nightsky_01..06`, `water_brown`, `lightning1frame*`, `smoke` textures. `sim-derive derive --map swamp` PASS (4 shapes, 24 hull planes, 65536 heights equal); `fixtures --map swamp --ticks 4000 --sim-wasm` PASS (peers agree, 14 tamper cases); `botzin-validate check` VALID ticks=4000 on peer0, peer1, pristine, INVALID tick 3180 on `one-input-changed` (`work/t-235/rust-gates.log`). Unit test `swamp_derives_and_its_replays_validate` ok (the shape list is sorted).
- **Item 4 PASS.** `asset-pack lighting` on `work/t-229/swamp/swamp_6be45340.ml`: the webp is `cmp`-identical to T-229's, and the `.rgb5551` output is `cmp`-identical to the original memory dump `original-terrain.rgb5551` (`work/t-235/lighting.log`).
- **Item 3 PASS.** `packages/sim/tests/swamp.rs` (copied from `world_5.rs`, 10 tests, `cargo test -p botzin-sim --test swamp -- --ignored`): heights over 41 x 47 vertices (the swamp is a shallow plain, 40 to 44.3, around the surface 40.33); four `emptySquares` runs; ray casts; no kill volume (no `Trigger` in the mission, `killVolumes` empty) and the water block re-read from `swamp.mis:1156-1193` (surface -59.6687 + 100 = 40.3313); a bot standing in the water is in liquid and unharmed (`OceanWater`); 20 spawns (some sample points lie 0.2 under the surface; the bot is placed one unit above its ground and is never in water); 65 statics (tree 27, tombstone2 19, tombstone1 10, tomb 9; 20 scales); 64 seeds start deterministically; 4000 ticks (10 explosions) replay with a rollback every tick, twice; the strike target test. clippy `-D warnings` (all targets) and rustfmt clean on `botzin-sim` and `botzin-sim-derive`; lightning lib tests 18 ok.
- **Item 2 PASS.** New mode `map-swamp` (`e2e/run.ts`, `mapMatchChecks('swamp')`) plus a generic check in `e2e/map-match.ts` (a map with a `Lightning` fires its first strike on the sim clock: spawned 1 at tick 381): 7/7 ok, console and page errors empty (`work/t-235/e2e.log`).
- **Item 5 PASS.** `map-environment.test.ts`: `swamp` joins the "every value is on its line" loop (sky 17, sun 47, terrain 57, water 1156, no fxSunLight; the loop now accepts a mission with no `detailTexture`) and a `describe('swamp reads from the content')`: night sky list and manifest route, fog `.4 .4 .5` at 200/500, volume `15 10 41` live (`fogStorm1 0`, percentage 1), sun 180/170 with the stock vector (not the stale `direction` line), water, `dirigible6`, the `Lightning(LightBoltz)` values. **Missing `detailTexture` default, from the binary:** the `TerrainBlock` field `detailTexture` is registered at `bin:0x617bce..0x617bd3` (offset `0x2f0`, type 9 filename); the constructor writes 0 to `[esi+0x2f0]` (`bin:0x61ac9e`, `mov [esi+0x2f0], ebx`, ebx 0; stock `terrData.cc:62` `NULL`); `onAdd` (`bin:0x61bac2..0x61bb04`) builds the handle (`DetailTexture`, type 0xa, into `+0x2f4`) only for a non-empty name (stock `terrData.cc:854`). So swamp's terrain has no detail pass; the reader and `match-engine.ts` already take `undefined` as none. **Sun elevation 170:** the stock `Sun` and `getVectorFromAngles` (as T-233) give light `-(cos P sin A, cos P cos A, sin P)` for azimuth 180: pinned in the test.
- **Lightning target wired.** See `docs/research/lightning.md`, "Target wired to the match". Files: `lightning.rs` (`pick_bot_target`, `controlled_bot`), `ffi.rs` (`Session::lightning_target`, `botzin_sim_lightning_target`), `sim-wasm.ts` (`lightningTarget`, bridge `ruleBuffer`), `lightning.ts` (`onTick`, ring of 8, `targeted`), `match-engine.ts` (`target`, `onTick` per sim tick). A strike ends on a bot only when it is the turn client's controlled bot (the original gives a control object to the turn client only: other bots are `playerInWarmup`). Browser check (`work/t-235/diag.ts`, `diag.json`): strike 0 for seed `[2, 3]` at server point (-136.29, -332.69); with the turn bot placed there `targeted: true`, end (-136.29, -332.69, 40.776); without, `targeted: false`, end on the ground at (187.25, -276.71). Presentation only: nothing enters `MatchState`, its hash or a golden.
- **Bolt vs `shore-tomb`.** `renderObject` (`bin:0x5046c0`) is additive as ported (`glBlendFunc(SRC_ALPHA, ONE)` at `0x504722`, `GL_MODULATE`, depth mask off; no `glBlendEquation` string in the binary; an empty strike texture binds name 0). The dark and blue ribbon in `shore-tomb.png` is **not a bolt**: the port frame at the same camera shows the same shape while `match.lightning()` reports `drawn 0`; it is the trajectory aid (T-156) in both frames. No stored original frame holds a bolt. Crop: `work/t-235/crop-bolt.png`.
- **Item 6 FAIL (not approved).** `work/t-235/capture.ts` at the four records (1024x768), masks `make_masks.py extra` (HUD x 1.28, bot box, two blimp rectangles), `frame-compare cells --cell 50 --bound 13`, all eight PNGs and the heat maps viewed. `smoke-water` is the 3 s-settled frame (the base frame had a port-only splash of blue particles at the bot's feet; the original shows none): `smoke-water-base.png` kept.

  | Frame       | Compared | Failing | Verdict |
  | ----------- | -------- | ------- | ------- |
  | under-fog   | 161      | 0       | PASS    |
  | east-island | 167      | 9       | FAIL    |
  | shore-tomb  | 155      | 21      | FAIL    |
  | smoke-water | 161      | 158     | FAIL    |
  - **Fog-volume check (T-204 carry): `under-fog` PASS**: the eye under the water (35.55) inside the volume 10..41 gives the original's teal haze over every compared cell.
  - **`smoke-water` (158 cells), two causes.** (a) Water: the port is one flat colour (104,102,125) = the fog colour, from 2 units out (rows y 640-670, 450-520); the original is brown (121,102,103) near, (123,109,115) far. With the eye raised to z 60 (`work/t-235/frames/smoke-water-z60.png`) the port water is brown like the original, so the haze of the live volume saturates the port water when the eye is 0.28 above the volume's top. By the band rule (`setupFog`: a gap band of 0.28, then the fog band; haze `0.67 * dist / 0.95 / 15`) a point 2 units away has haze about 0.1; the port shows about 1. `HYPOTHESIS`: the water's per-vertex haze (`waterBlock.cc:36-39`) is taken at coarse vertices far from the eye and interpolated; the original's fluid has finer vertices near the eye. Not checked in the code. (b) Sky: the original is brighter by a grey +15..+40 (top rows +15..+21, near the horizon left +40); the port's sky at the top does not change with eye height (z 41.28 and 60 give the same pixels), and `shore-tomb` (eye 42.0) differs only by -8..+8. `HYPOTHESIS`: the original's sky fog bans are on at this eye (the fog line is the volume top 41, eye 41.28); not checked.
  - **`shore-tomb` (21 cells):** bottom-left water 0-250 x 500-650 (12 cells) bluer in the port (dB +15..+38; original (107,89,83), port (107,99,111)); far right shore 850-950 x 350 lighter in the port (+25..+38); cells 118, 119, 139, 140 right of the moon (-13..-25), 109.
  - **`east-island` (9 cells):** the right horizon 650-1024 x 300-400, port darker (dL -15..-34), cell 160 lighter.
  - **`swampSmoke` nodes (T-266):** none of the 4 nodes (z -76.8..-91.6; xy (57.9, -243.2), (-34.2, -423.0), (-87.8, -288.7), (120.6, -437.7)) is visible in any original frame or any port frame (`smoke-water`'s eye looks at x 57.9 toward y -243, the node of that name, under the water and terrain in both). Cells to report: none.

- **Classic:** not run (orchestrator); `world_1` and `iceland` files untouched; no re-bless.
- **Review board.** `work/review-t235/manifest.json` (4 items): `botzin-review-board serve` on 8799: `READY`, HTTP 200, stopped; nothing left running.
- **Files changed:** `packages/sim/src/lightning.rs`, `packages/sim/src/ffi.rs`, `packages/sim/tests/swamp.rs` (new), `tooling/sim-derive/src/tests.rs`, `apps/game/e2e/run.ts`, `apps/game/e2e/map-match.ts`, `apps/game/src/match/sim-wasm.ts`, `apps/game/src/renderer/lightning.ts`, `apps/game/src/renderer/lightning.test.ts`, `apps/game/src/renderer/match-engine.ts`, `apps/game/src/renderer/map-environment.test.ts`, `docs/research/lightning.md`, this file; under `work/` (git-ignored): `t-235/`, `review-t235/`, `converted/` (pack output, `swamp_light.webp`, `dirigible6.json`), `t-235-pack.log`, `packages/sim/dist/botzin_sim.wasm` rebuilt.

### T-306 re-score at 800x600 (2026-11-14, worker note, not an attempt)

Port rendered at 800x600 from the T-229 record and bilinear-scaled to 1024x768 (`apps/game/e2e/map-capture.ts`, scaler: `docs/research/original-capture-scaling.md`), `frame-compare cells` with this task's `work/t-235/masks`, real GPU. Run record `work/runs/a161dbf-41bee6985df2331a/t306-swamp.result` (log `work/t-306/rr-swamp.log`; frames `work/t-306/swamp/`).

| Frame       | Compared | Failing |
| ----------- | -------- | ------- |
| shore-tomb  | 155      | 16      |
| smoke-water | 161      | 99      |
| east-island | 167      | 12      |
| under-fog   | 161      | 41      |

### Re-score on the real GPU with sRGB screenshots (T-311 phase 2, 2026-11-14)

`map-capture.ts run swamp` on the RTX 3070 (`nvidia/ampere`), launched with the sRGB output switches, no embedded profile; failing cells per
shot, T-306's real-GPU number in brackets: shore-tomb 10 (was 16), smoke-water 98 (99), east-island 10 (12), under-fog 0 (41). Record `work/runs/707daf5-ae040e8a5a56e307/t311-swamp.result` (frames `work/t-311/maps/swamp/`). Failing cells are the map's own
gaps, not oracle failures.

### 2026-11-16 orchestrator: capture timing changed under this map (T-299)

`apps/game/e2e/map-capture.ts` now takes every shot at the original frame's age from the record (T-299, validated).
`smoke-water`'s `settleMs` 3000 (T-235 attempt 1) was tuned at the old 3000 ms timing and now adds to the shot's age:
re-score `smoke-water`, then cite the settle from the record or drop it.
