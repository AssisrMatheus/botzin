# T-232: The port plays `Islands` (the islands map)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `Islands`: (1) `asset-pack --mission Islands` builds; (2) `?map=Islands` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map Islands` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `Islands.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 1/3
- **Depends on:** T-224, T-226, T-204 (volumes 2/3 accepted or drawn), T-229, T-244 (frame check)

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
- [ ] Frame by the cell rule, owner-approved, including the fog-volume check (T-204 carry; after T-244)

## Questions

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
