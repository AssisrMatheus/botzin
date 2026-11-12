# T-232: The port plays `Islands` (the islands map)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `Islands`: (1) `asset-pack --mission Islands` builds; (2) `?map=Islands` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map Islands` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `Islands.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 3/3 (attempts 1-3 were progress on the map, not failures)
- **Depends on:** T-224, T-226, T-204 (volumes 2/3 accepted or drawn), T-229, T-244 (frame check), T-245 (ban blend),
  T-246 (underwater filter, done), T-253 (surface from below)

## Objective

`?map=Islands` loads `Islands.mis` with everything the map owns taken from the original's data, each value cited, and plays
a full match. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md), section `Islands`.

## Map-specific work

- `Islands.ter` and `Islands.mis` have a capital I; `islands.png`, `islands_sl.png` lower case. Stem stays `Islands`
  (the `MissionList` file name, `missionList.cs:63-72`).
- `Trigger(KillTrigger)` `Islands.mis:836-841` has no `damageType`; `content-import` `mission.rs:258` rejects it. Port what
  the original does with an empty damage type (`KillTrigger::onEnterTrigger`, `fxdata.cs:2438`, and the kill line), cited.
- 36 `TSStatic`: palmtree x21, column x11, moai x2, ruin, tomb (scales to 1.29); `Movie(dirigible7)`.
- Water `UseDepthMask 0`, `surfaceOpacity .8` (T-226); Sky fog volumes 2/3 `300 150 150` (T-204).

- T-204 carry (2026-11-11): the fog-volume frame check against `work/t-229/Islands/frames/*.png` (cameras in `cameras.md`) waits for this map to load; the port reads all three volumes and draws them (`world-fog-volumes.ts`).

## Done when

- [x] Pack builds; content and sim-derive blob for `Islands`
- [x] Match starts and plays to a verdict by `?map=Islands`
- [x] Sim determinism and replay validation tests
- [x] Lightmap byte-exact (T-229)
- [x] Environment unit tests re-read the `.mis`
- [x] Frame by the cell rule, including the fog-volume check (T-204 carry): 3 frames 0 failing cells, ruins-near 7 failing, all T-253; **owner-approved 2026-11-12** (all four frames; fitted clock for ruins-near)

## Questions

- **Owner, 2026-11-12 (review-board `work/review-1112-owner/review-result.json`):** `Islands-west-water` approve; `Islands-east-far` approve; `Islands-south-sea` approve; `Islands-ruins-near` approve; underside cells: `islands-underside` use the fitted clock in captures (T-253: fed water clock 8.81 s for the ruins-near capture; capture calibration only, never a port constant). Item 6 approved.

- 2026-11-11 (orchestrator, from attempt 2): `west-water` cells 215, 232, 233, 234 are near-water ripple highlights whose
  phase cannot be synced to the original's shot (the record's sim time made every frame worse). Mask them as animated
  content under the cell rule, or keep them as failing cells? Asked the owner.
  **Answer (owner, 2026-11-11, review-board `work/review-t232-ripples/review-result.json`):** mask them as animated
  ripples ("it's just animation"). Masks `ripples-owner-2026-11-11-c215/c232/c233/c234` in `work/t-232/extra-masks.json`,
  applied by `make_masks.py extra`.

- 2026-11-11 (orchestrator, from T-246): Islands `ruins-near`'s 14 waterline and bank cells (y 300 row x 0-300 and 650; y 200-250,
  x 200-300) follow the wave phase, which the original's shot cannot be synced to (T-246 validation). Mask them?
  **Answer (owner, 2026-11-11, review-board `work/review-t246-waterline/review-result.json`):** mask them ("it's just the wave
  moving"). Masks `wave-owner-2026-11-11-<x>-<y>` in `work/t-232/extra-masks.json`. The 7 surface-from-below cells are T-253.

## Attempt log

### Attempt 1 (re-analyst, 2026-11-11): items 1-5 PASS, item 6 waits for T-244

- **Why `?map=Islands` failed.** `match-statics.ts` `SHAPE_FILE` was an allow-list of iceland's and world_1's shapes (`alientree|moai|ribon|skull|woodbridge...`), so
  `palmtree`, `column`, `ruin` read as "invalid static shape". Now any `scene/<word>.dts` (the dev server's own route
  pattern); no per-map code. (T-244 also edits that file: only the `SHAPE_FILE` hunk is mine.)
- **Item 1 PASS.** `asset-pack build --mission Islands --mission iceland` (KTX 4.4.2 from `~/.local/opt/ktx-4.4.2`): `PASS asset-pack: 110 assets ... 0 missing; 73 TSStatic objects match the content pack`
  (`work/t-232-pack.log`); `dirigible7.json` by `asset-headers movie` (PASS, 11 keys); `sim-derive derive --map Islands` PASS
  (5 shapes, 46 hull planes equal); `fixtures --map Islands --ticks 4000 --sim-wasm` PASS (peers agree, 14 tamper cases, `work/t-232/islands-fixtures`);
  `botzin-validate check` VALID ticks=4000 on peer0, peer1 and the pristine case, INVALID tick 3180 on `one-input-changed` (as `cases.json`).
  Unit: `islands_derives_and_its_replays_validate` (`tooling/sim-derive/src/tests.rs`) ok.
- **Lightmap wiring.** `asset-pack lighting --input work/t-229/Islands/Islands_5012219a.ml --out work/converted/data/terrains/Islands_light.webp` (absolute paths) gives a file `cmp`-identical to T-229's; the dev server lists every `<stem>_light.webp` already. Item 4 PASS: the same
  decode to `.rgb5551` is `cmp`-identical to the original's memory dump `work/t-229/Islands/original-terrain.rgb5551` (524288 bytes).
- **Item 2: the empty damage type, from the scripts.** See `research/all-maps.md`, "Islands as ported": `Damage` takes `""`, `onDeath` sends the suicide line and
  scores a self kill; the sim and `kill-lines.ts` already did this for any type. Pinned by `a_bot_in_the_kill_volume_without_a_damage_type_dies_with_an_empty_type` and the
  `kill-lines.test.ts` case.
- **Item 3 PASS.** `cargo test -p botzin-sim --test islands -- --ignored`: 9/9 (heights over the 51 x 45 vertices of the mission area, the one empty square, ray casts, kill volume and water re-read from `Islands.mis`,
  spawns incl. the radius-2 spheres 1 and 3 whose cast misses as `getTerrainLevel` does, the 36 statics, 64 seeds start deterministically, 4000 ticks with 9 explosions replay with a rollback every tick twice).
  Clippy `-D warnings` and rustfmt clean on both crates. e2e: `bun run e2e/run.ts --mode map-islands` (new `e2e/map-match.ts`, generic over the stem): PASS, `?map=Islands&bots=2` gives 4 bots (2 per client) alive inside the area above the water surface (240.6),
  the first turn starts, killing client 1's two bots ends the match with `winnerTeam 1`, phase `over`, empty console and page errors.
- **Item 5 PASS.** `map-environment.test.ts` (13 tests) adds Islands to the "every value is on its line of the .mis" loop (sky 17, sun 47, terrain 57, water 311, fxSunLight 779: fog volumes `100 0 75`, `300 150 150` x2, `UseDepthMask 0`, sun 240/25) and a content test.
- **Item 6 not done.** T-244 (fog consumers) has not landed; per the orchestrator the frame scoring waits. Prepared: `work/t-232/capture.ts` (port at the four camera records, 1024x768), `work/t-232/make_masks.py` (HUD, bot box; blimp rectangles to add),
  and a dry run of `west-water` at today's tree (`work/t-232/dry/west-water.png`): the sky, islands, palms and ruin match the original by eye; the water looks lighter and more opaque than the original's (to score).
- **Next worker:** after T-244 lands, run `bun work/t-232/capture.ts` under the locks, view the pairs, add blimp/smoke rectangles to `masks`, score with `frame-compare cells` against `work/t-229/Islands/frames/*.png`, include `ruins-near` (camera under the surface, z 239.77 < 240.6: the T-204 fog-volume check), build the review-board set under `work/review-t232/`.

### Attempt 2 (re-analyst, 2026-11-11): item 6 FAIL on all four frames; two causes found, no source edited

- **Capture.** `bun work/t-232/capture.ts` at HEAD (under the locks), 1024x768, `work/t-232/frames/{ruins-near,west-water,east-far,south-sea}.png` + `capture.json` (camera state equals the records: e.g. west-water eye -238.9335, 429.9772, 248.9783, forward -1, 0, 0; vertical FOV 73.74). All eight PNGs (port and original) were viewed.
- **Masks (`work/t-232/masks/*.json`, from `make_masks.py`, unchanged).** HUD rectangles = T-215's 800x600 list x 1.28 (top bar, debug tab, player list, radar, speed, bottom bar); `bot` = camera-aligned box (feet +-1.0 x +-0.5, -0.3..2.6 up, 10 px pad) projected from the record's matrix: covers the bot, its shadow and name tag in both frames (port bot x 424-545 against box x 352-632 on east-far). **No blimp or other moving content rectangle added: none of the eight frames shows `Movie(dirigible7)`, smoke, particles or items** (viewed). The water's animated ripples and the clouds are not masked: masking them would hide the water/sky colour, a static quantity.
- **Scores** (`frame-compare cells --masks ... --cell 50 --bound 13`, heat maps `work/t-232/score/heat-*.png`, masked frames `work/t-232/score/masked-*`):

  | Frame      | Compared | Failing | Verdict |
  | ---------- | -------- | ------- | ------- |
  | west-water | 169      | 21      | FAIL    |
  | east-far   | 161      | 23      | FAIL    |
  | south-sea  | 162      | 24      | FAIL    |
  | ruins-near | 161      | 161     | FAIL    |

- **The water itself passes.** The dry run's "lighter and more opaque" was an eye reading: west-water means over three water rectangles, port minus original: (220,460,150,100) +2.9, +3.1, +3.4 RGB; (300,400,100,30) +2.5, +0.5, +1.0 (`frame-compare region`). Islands' single-texture path (`UseDepthMask 0`, `surfaceOpacity .8`, `Islands.mis:311-338`) needs no change. The same holds for island terrain, sky, palms, ruin, moai in all three above-water frames.
- **Failure A, 21-24 cells per above-water frame: the sky fog band at the horizon (y 300-400), red channel only (dR +13..+23, dG/dB < 8).** Every row of cells at y 300-400 in west-water, east-far and south-sea. Diagnosis from data: port and original agree above the band (y < 310) and below it (y >= 386); inside it, the original's red is the straight 8-bit blend of the sky and the fog colour `(0.2, 0.7, 1.0)` = (51, 179, 255) (`Islands.mis:30`) at a linear alpha ramp, while the port's is that blend done **in linear light**. South-sea, x 900: the original's red at y 330, 346, 358 = 202, 158, 124 gives alpha 0.256, 0.473, 0.64 against sky red ~254 and fog red 51; blending those alphas in linear light predicts 224.6, 194, 166, and the port's measured values are 225, 194, 165. (Green and blue differ by 2-6 because the fog colour is close to the sky there.) Cause: the sky bans (`sky.ts:187-215`, `SrcAlpha, OneMinusSrcAlpha`) blend into the pipeline's linear half-float target (`pipeline.ts:1`, ADR 0015 slot `scene`), and the encode runs after (`output` slot); the original (`glBlendFunc`, 8-bit, `bin:0x5c9f30` back buffer) blends encoded values. T-200 matched iceland and world_1 to 3 because their fog colour is close to the sky colour behind the band; Islands' saturated blue fog over a cream sky exposes it. **Proposed change (not applied):** make the ban blend in the encoded domain. Either (1) fold the ban alpha into the sky box's fragment shader (`sky.ts` box material): `out = decode(mix(encode(sky texel), fogEncoded, alpha(P)))`, with `alpha` the ban's linear ramp in the box's height (the ban strip lies on the box: `calcBans` `sky.cc:942`; HYPOTHESIS that the two coincide, to be checked against `sky-state.ts`), and drop the framebuffer-blend ban mesh; or (2) a `volumetrics`-slot stage that reads the scene colour and a ban-alpha channel (MRT) and mixes in the encoded domain only where the depth is the far plane. Option 1 needs no new pass. The same linear-vs-encoded gap applies to every other framebuffer blend (water filter, shadows, particles) and is the cause of the "a few percent" noted in `research/player-water.md`. Expected result: the 21-24 band cells drop to 0 in east-far and south-sea (their only failures); west-water keeps 5 (below).
- **Failure B, west-water, 5 more cells.** Cells 215, 232, 233, 234 (near water, bottom left, +-14..19 on all channels, absolute mean diff 15-18): ripple highlight positions of the near water differ (viewed, `work/t-232/score/terrain-crop.png`). The water clock does not match: `SECONDS = Sim::getCurrentTime()*0.001` (`fluid.h:74`) and the records' `sim=` is `getSimTime()` at the 3 s `schedule` (`work/t-229/t229.txt`). **Tried:** advance the port's fed clock (the water clock under `clock=manual`, `water-clock.ts`) to the record's `sim` seconds (112.431, 170.673, 229.070, south-sea 282.644 + 3 = 285.65) before the screenshot (`work/t-232/capture-sync.ts`, `frames-sync2/`, `match.frames().fedMs` read back 112327 etc., 0.1 s early): **worse**, 42 / 25 / 38 / 149 failing cells (21 / 23 / 24 / 161 unsynced). So the record's sim time is not the shot's water time (it is read 3 s of schedule granularity before the PlayGui render breakpoint, and the bot's mounting delay is unknown; same finding as `research/sky-water.md` at its "phase match" paragraph). `HYPOTHESIS`: with the wave and ripple phase unsyncable these cells are random content under the cell rule ("animated shapes"); the owner decides whether to mask four near-water cells. Cell 27 (300,50): dB -13.4, the sun halo is whiter in the original (viewed, `work/t-232/score/cell27-crop.png`); `HYPOTHESIS` flare size or intensity (not investigated; one cell).
- **Failure C, ruins-near (camera 0.83 under the surface), whole frame.** Regressing the original on the port per pixel, region by region: left terrain orig = 0.51 port + (27, 72, 69), r 0.98 / 0.98 / 0.96; right wall orig = 0.57 port + (23, 68, 68), r 1.0. A uniform overlay: the original is the port frame blended once more with a colour of about (51, 153, 153) = `glColor3f(.2, .6, .6)` (the stock filter colour, `player-water.md:142`) at alpha ~0.45 (simulated: port*0.55 + (51,153,153)*0.45 passes the terrain cells; d 0.35 to 0.5 tried, `work/t-232/score/sim-ruins-d*.png`). In total the original's tint is alpha ~0.63 where the port has 0.30 (`water-eye.ts:25` `UNDERWATER_FILTER = [.2, .6, .6, .3]`). **Mechanism not found:** `HYPOTHESIS` the original draws the filter more than once (two or three 0.3 quads: 1 - 0.7^2 = 0.51, 1 - 0.7^3 = 0.66) or applies the fluid's own underwater fog on top; the binary's `GameRenderFilters` is unrecognised (`player-water.md:144`), so the next worker must find where the original draws it (search `glColor4f` callers that run when `mCameraSubmerged`; the quad's draw in `bin` near `PlayGui` render `0x56d686`, `game.cc` `GameRenderFilters`) before editing. With d = 0.45 applied, 21 cells still fail (the top band y 100-250 and the waterline, dL +12..+55): the original's waterline on the wall rises to y ~155-250 at the left while the port's sits at y ~340 (the surface seen from below and the wave height at the shot differ, `waveMagnitude 2` gives +-1 unit against an eye 0.83 under). Not resolved; needs the fluid's wave phase for that shot.
- **Not done / next worker.** Fix A (encoded-domain ban blend) is a self-contained renderer change with a measurable target (east-far and south-sea: 0 failing cells); apply it, rerun `work/t-232/run-capture.sh` and the four `cells` commands above (masks fixed). For ruins-near: find the filter's true alpha or draw count in the binary (REA on `work/t-183/botzin.patch.exe`), then the waterline. Item 6 stays unticked (FAIL; owner approval not asked).
- **Review board.** `work/review-t232/manifest.json` (4 items, needle compares port|original with masked views, failing cells outlined; every item FAILs today, so it is not ready for the owner). Validated by starting `botzin-review-board serve` on port 8799: `READY http://127.0.0.1:8799/`, stopped at once. No server, dev server or browser left running (`pgrep` checked).
- **Files (all under `work/t-232/`):** `capture.ts`, `capture-sync.ts` (the clock experiment), `run-capture*.sh`, `frames/`, `frames-sync/`, `frames-sync2/`, `masks/`, `score/`.

### Attempt 3 (re-analyst, 2026-11-12): item 6 passes the cell rule except the 7 T-253 cells; owner approval pending

Attempts 1-3 were progress on the map (loading, then two found causes, then fixes landing elsewhere), not failures; the task does not move to `blocked/`. No source edited.

- **Capture.** `work/t-232/run-capture-a3.sh` (`capture.ts` unchanged, identical to `work/t-245/capture.ts` apart from the header comment) at HEAD a3825c2 under the heavy and e2e locks, `OUT=work/t-232/frames-a3/`, 1024x768; log `work/t-232/capture-a3.log`. Masks from `python3 work/t-232/make_masks.py extra` (HUD, bot box, the 4 owner ripple cells on west-water, the 14 owner wave cells on ruins-near). All eight PNGs viewed.
- **Scores** (`frame-compare cells --cell 50 --bound 13 --masks work/t-232/masks/<shot>.json`; heat maps and masked frames in `work/t-232/score-a3/`):

  | Frame      | Compared | Failing | Verdict                 |
  | ---------- | -------- | ------- | ----------------------- |
  | west-water | 165      | 0       | PASS                    |
  | east-far   | 161      | 0       | PASS                    |
  | south-sea  | 162      | 0       | PASS                    |
  | ruins-near | 147      | 7       | FAIL, all T-253 (below) |

- **ruins-near failing cells:** 48 (300,100), 49 (350,100), 68 (250,150), 69 (300,150), 70 (350,150), 71 (400,150), 72 (450,150): port brighter, dR +12.0..+13.2, dG +13.1..+14.4, dB +10.1..+11.5, dLuma +12.5..+13.7. Cause: the water surface seen from below (the original's underside shows the wave surface with its own fog/tint above the wall; the port's is a flat lighter teal), exactly T-253's cells. No new cause. The underwater filter alpha (T-246) now matches elsewhere in the frame: all non-surface cells pass.
- **Previous causes closed:** the horizon band (T-245), sun halo cell 27 (T-217), the whole-frame tint of ruins-near (T-246); the island terrain and the 4 ripple cells are masked by the owner's answers.
- **Item 6:** ticked as "passes the cell rule except owner-masked and T-253 cells". **Owner approval is still pending** and T-253 must land for ruins-near to pass without exception; the task stays in `open/`.
- **Review board.** Rebuilt `work/review-t232/manifest.json` (4 items; masked views, failing cells outlined red, owner masks outlined orange). Validated: `botzin-review-board serve ... --port 8798` printed `READY http://127.0.0.1:8798/`, then was stopped; no review board, dev server or browser of mine is left (a Chrome started 02:26 by another job was not touched).
- **Files:** `work/t-232/frames-a3/`, `work/t-232/score-a3/`, `work/t-232/run-capture-a3.sh`, `work/t-232/capture-a3.log`, `work/t-232/masks/*.json` (regenerated, same content), `work/review-t232/`, this file.

### Validation (re-architect Opus, 2026-11-12)

**Items 1-5 PASS, item 6 ready for the owner.** Run on HEAD (1f961ed; `apps/game` from `git archive HEAD` in
`work/t-232-val/head/`, because other workers have uncommitted renderer edits; WASM from the main tree's `packages/*/dist`).

- Item 3: `cargo test -p botzin-sim --test islands -- --ignored` 9/9 ok (`work/t-232-val/sim-islands.log`);
  `cargo test -p botzin-sim-derive islands_derives_and_its_replays_validate -- --ignored` ok (`sim-derive.log`).
- Item 2: `bun run e2e/run.ts --mode map-islands` (export) `PASS game e2e`: 2 killed, phase `over`, winner 1, console
  and page errors empty (`e2e-map-islands.log`).
- Item 4: `asset-pack lighting` on `work/t-229/Islands/Islands_5012219a.ml`: `.rgb5551` `cmp`-identical to
  `original-terrain.rgb5551`; `.webp` identical to T-229's and to the served `work/converted/data/terrains/Islands_light.webp`
  (`lightmap.log`).
- Item 5: `map-environment.test.ts` 20/20 on the export (Islands: 2 tests, 124 expects; `env-tests.log`).
- Item 6: re-captured the four frames (`work/t-232/capture.ts` unchanged, `work/t-232-val/frames/`), scored with
  `work/t-232/masks/*.json` (`work/t-232-val/score/`): west-water 165 compared / 0 failing, east-far 161/0, south-sea
  162/0, ruins-near 147/7. The 7 are cells 48, 49, 68-72 with dR +12.0..+13.2, dLuma +12.5..+13.7, identical to
  attempt 3 within 0.1: exactly T-253's cells. Masks checked: ruins-near masks HUD, bot box and the 14 owner wave cells,
  nothing over y 100-150 x 250-450; west-water the 4 owner ripple cells. All four pairs viewed
  (`score/pair-*.png`): no unmasked difference beyond the ruins-near waterline height.
- Note: Islands frames are 1024x768 (T-229's native captures), so the grid is 21x16, not the 16x12 the cell rule
  quotes for T-211's 800x600 frames; the rule's bound and cell size are applied unchanged.
- **Left:** the owner's review-board approval (`work/review-t232/`) and the T-253 mask-or-clock answer. If the owner
  picks the clock, `work/t-232-val/frames-t253/ruins-near.png` (fed 8.81 s) passes 147/0; if the mask, the 7 cells join
  `extra-masks.json`. Either way item 6 then passes with no port change.
