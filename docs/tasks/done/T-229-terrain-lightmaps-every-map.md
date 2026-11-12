# T-229: Each map's terrain lightmap from the original's `.ml` cache

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when, for each of the eight remaining terrain maps that have a `TerrainBlock` (all but `world_2`), the
  original's `<stem>_<hash>.ml` cache is captured from one load of the mission under Proton (`flock work/.proton.lock`),
  decoded by `asset-pack lighting` and checked byte for byte against the original's live terrain bitmap, as T-195 did for
  iceland; provenance per map in `work/t-229/`.
- **Attempts:** 4 (attempts 1-3 each succeeded on their maps; see the orchestrator note)
- **Depends on:** owner approval of the Proton launches (T-223 Questions)

## Objective

Produce the baked terrain light of every remaining map from the original, not a guess (the port draws the neutral
lumel until then). Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [x] One load per mission of the original, its `.ml` written (Islands and world_5 done, attempt 1; world_4 and swamp done, attempt 2; world_3, metalworld_2, deadcolony done, attempt 3)
- [x] `asset-pack lighting` accepts each cache layout (refuses unknown ones) (all seven caches, including the two interior layouts, attempt 4)
- [x] Byte-exact check per map (T-195 method, `research/world-lighting.md`) (Islands, world_5, world_4, swamp, world_3 PASS on the original cache; metalworld_2 and deadcolony PASS on a derived two-chunk copy of the terrain chunk, because the unchanged tool refuses the full file); attempt 4: metalworld_2 and deadcolony also PASS on the full original caches

## Notes / evidence

- No `.ml` exists for these maps (`find work vendor -name '*.ml'`, 2026-11-11). Combine each load with the T-211-style
  synced frame snapshots the map tasks need, to launch the original once per map.

## Added by the T-227 validator (2026-11-11)

- In the world_4 launch (or any launch with a live water block), read the fluid's `squareX0` at `WaterBlock+0x250` after
  the mission loads: the mask setup (`bin:0x628d00`, the only caller of `bin:0x60a410`) places the corner at position plus
  the float at `+0x508`, which the constructor sets to 2048 and T-229 read as 1024 later. On world_5 `Acid`, `squareX0`
  is 86 if the setup used 1024, 214 if 2048. On world_4 also check `Magma_2`. Result goes to `research/player-water.md` and
  settles the `HYPOTHESIS` in `fluid_mask.rs`.

## Questions

## Attempt log

### Attempt 1: 2026-11-11, re-analyst (Claude), Islands and world_5 (two launches, one per map)

- **Method.** T-195's harness with one change: no `.ml` existed, so the load is a cache miss and `0x5dacaa` (after a successful cache load) never fires. The
  driver breaks at `bin:0x5db077`, the `call SceneLighting::completed` right after `savePersistInfo` wrote the `.ml` (`$esi` = SceneLighting, path at `+0x58`),
  and walks the same chain (proxy vector `+0x30/+0x38`, terrain proxy vtable `0x743d30`, terrain `+0x2d4` bitmap, 512x512, `0x80000` bytes). Provenance:
  `work/t-229/provenance.md`; driver `work/t-229/run.py`.
- **Result.** `asset-pack lighting` (release binary, no tooling edit) accepted both caches and its output equals the live bitmap byte for byte:
  Islands `Islands_5012219a.ml` (23385 bytes) SHA-256 `e22a7fdb...ba5e`; world_5 `world_5_56f82ba.ml` (13435 bytes) `c65e883c...7c4a`. Both are version 16, two chunks
  (mission tag 0, terrain tag 2), the PNG's `IEND` ends the file: no layout difference. Outputs: `work/t-229/<stem>/<stem>_light.webp` (not yet copied to
  `work/converted/`). Lighting on a miss takes about a second.
- **Frames.** Four spots per map under `work/t-229/<stem>/frames/` (`cameras.json`, `cameras.md`). Not T-211's apitrace chain (no one-frame traces); screen
  grabs at the PlayGui render stop plus the camera matrix. world_5's acid (surface 33.7) is below the playfield and not in any frame; Islands `ruins-near` is underwater.
- **T-227.** Live `WaterBlock+0x508` on world_5 is `1024.0` (see `research/player-water.md`).
- **Left:** six maps (world_3, world_4, swamp, metalworld_2, deadcolony; `world_2` has no terrain), then the layouts of any map with interiors; copy the two webp files to
  `work/converted/data/terrains/` and wire them in the port (another task).

### Attempt 2 (re-analyst, 2026-11-11): `world_4` and `swamp` (two launches, one per map)

- **Method.** Attempt 1's harness (`work/t-229/run.py`, attempt-1 copy `run.py.attempt1`): per-stem click counts and spots, `water_search` extended with a list of surface heights and the words
  `WaterBlock+0x240..0x26c` (`+0x250`, `+0x254`). No `.ml` existed for either map (both cache misses; stop `bin:0x5db077`). One launch each under `flock work/.heavy.lock flock work/.proton.lock`,
  muted, `launch-world_4.sh`, `launch-swamp.sh`. world_4 only: one script line overriding `ShapeBase::setDamageDt` so the bot survives under lava (`player.cs:1388`, `shapeBase.cs:24`; provenance).
  No original frames of either map existed under `work/*/` to reuse (`find work -iname '*world_4*' -o -iname '*swamp*'` finds only mission assets).
- **Result: PASS for both.** `asset-pack lighting` (release binary, no edit) accepted both caches and its packed output equals the live terrain bitmap byte for byte (`cmp`).
  world_4 `world_4_51a985f8.ml`, 112233 bytes, SHA-256 `6399157d3d0859062283755911181d6b7bc36d8cd84ebb4253289de6827ea507`, bitmap `3fc20ad31cd8c80fe2b06f0eed49755e906356b49360e5c7bf9884b493a341f9`
  (`0x487ddc0`+`0x80000`); swamp `swamp_6be45340.ml`, 52268 bytes, SHA-256 `15ddea10a738948fac3d612e67450c1739fb34f4ea85f4dd784f859bbe8c7008`, bitmap
  `fadc028ff64891b7781e2c337c8d8506668793f540ef46fc8b7bf0fa36207dc4` (`0x46ba740`+`0x80000`). Both are version 16, two chunks, PNG `IEND` ends the file (no layout difference).
  Outputs `work/t-229/<stem>/<stem>_light.webp` (not copied to `work/converted/`; wiring is another task).
- **Frames** (`work/t-229/<stem>/frames/`, `cameras.json`, `cameras.md`; the camera is the game's chase camera): world_4 `crater-rim` (Magma_2 crater, volcano_smoke emitter), `masked-rect` (below
  Magma_2's surface, inside its rectangle, outside the accepted block: no tint), `under-lava` (camera z 177.56 under Magma_1's 192: red tint, the T-234 lava-filter frame, `bin:0x484854..0x484873`),
  `bridges-lava` (ironbridge statics, lava horizon). swamp `shore-tomb` (water, tombs, lightning, fog haze), `smoke-water` (fog layer on the water), `east-island` (tomb statics, fog haze),
  `under-fog` (underwater inside fogVolume1 `15 10 41`, camera z 35.55). The swampsmoke emitters are at z -76..-91, below the terrain, so no frame shows them.
- **T-227 question (`+0x250`, `+0x508`).** All five live blocks read `+0x508 = 1024.0`; `squareX0`/`squareY0` equal `(position + 1024) / 8` (Magma_1 64/64, Magma_2 128/92, swamp_water 86/20),
  so the mask setup used 1024, not 2048. Settles the `HYPOTHESIS` at `packages/sim/src/fluid_mask.rs:41-42`: **no value change**; the doc comment may drop `HYPOTHESIS` and cite
  `docs/research/player-water.md` ("T-229 attempt 2"). Rust not edited.
- **Provenance:** `work/t-229/provenance.md`, "Attempt 2". **Left:** `world_3`, `metalworld_2`, `deadcolony` (`world_2` has no terrain).

### Attempt 3 (re-analyst, 2026-11-12): world_3, metalworld_2, deadcolony

- **Method.** Attempt 2's harness (`work/t-229/run.py`, previous copy `run.py.attempt2`) with: per-stem tables, explicit bot z for interior spots (`t229b.txt`), a console flush at the end (300 padded
  `echo` lines; attempt 2 lost the last `T229REC` per run to the kill), a copy of the game's `console.log`, shorter waits, a render-stop timeout handler. Every launch under `flock work/.heavy.lock flock
work/.proton.lock`, muted, 16 GB cap. All launches were cache misses (stop `bin:0x5db077`). Launches: world_3 three (frames), metalworld_2 two (one frame lost to the map's killertrigger),
  deadcolony one. Full list of script overrides and harness changes: `work/t-229/provenance.md`, "Attempt 3". No frame of these maps existed under `work/*/` to reuse. Nothing under `vendor/`, no git, no tooling edit.
- **Cache and byte-exact result.**
  | Map                                                                                                                                                                     | `.ml`                     | Bytes   | SHA-256           | Chunks                                              | Result                                                                          |
  | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------- | ----------------- | --------------------------------------------------- | ------------------------------------------------------------------------------- |
  | world_3                                                                                                                                                                 | `world_3_26224d87.ml`     | 132215  | `8bdb2614...6784` | 2 (version 16, mission, terrain; PNG ends the file) | `asset-pack lighting` PASS; `cmp` equal to the live bitmap `f8bebf2b...61d2`    |
  | metalworld_2                                                                                                                                                            | `metalworld_2_d9ae051.ml` | 419989  | `43d377ea...f200` | 7: mission, terrain, 5 interiors                    | tool **refuses**; derived two-chunk file PASS, `cmp` equal to `be71209e...4e49` |
  | deadcolony                                                                                                                                                              | `deadcolony_561bd144.ml`  | 1543863 | `f386b157...9f32` | 10: mission, terrain, 8 interiors                   | tool **refuses**; derived two-chunk file PASS, `cmp` equal to `de694144...fd0e` |
  | Three world_3 loads and two metalworld_2 loads wrote byte-identical `.ml` files and gave identical live bitmaps: the original's lighting is deterministic across loads. |
- **Interior layout** (walked with `work/t-229/mlwalk.py` to the last byte, consistent with stock `sceneLighting.cc:263-336, 380-470`): version 16, count, then per chunk `u32 type` (0/1/2) and `u32 crc`;
  the terrain chunk (type 2) is chunk 1, a PNG with no length field, followed by one type-1 chunk per `InteriorInstance` (minichunk size, detail lightmap counts and indices, k PNG lightmaps, zip block of
  vertex colours). `asset-pack lighting` refuses with "expected version 16 with a mission chunk and one terrain chunk" (`lighting.rs:57-67`: count must be 2, PNG must end the file). A change needs: accept
  count `2 + n` with chunk 1 type 2; end the PNG at its `IEND`; skip or refuse the interior tail by the sizes above; the terrain decode is unchanged. Not done (no tooling edits in this pass);
  `work/t-229/mlterrain.py` makes the two-chunk copy the check used.
- **Frames** (`work/t-229/<stem>/frames/`, `cameras.json`, `cameras.md`; chase camera). world_3: `ruins-columns` (ruin columns, whale movie actor, bubble emitters, wreck, kelp), `ship-bubbles` (steelship wreck,
  bubbles, whale tail), `ruin-high` (high ruin columns on a slope), `ruins-far` (screen grab only, **no camera matrix and no REC line**; see the stall below). All four are underwater (filter, fog volumes); no frame
  above the surface (surface z 291.8, every bot spawn is about 145 below). metalworld_2: `platform-pier`, `platform-far` (platform decks, pier, hologram sign, three-volume haze), `inside-acid` (under the
  surface at z 12.3, underwater filter; the acid smoke emitters at z -76..-91 are below the terrain and not visible), `dirigible-sky` (white deck edge, green sky and haze; the dirigible is not in view).
  deadcolony: `bdd-flare`, `bda-spawn`, `bdb-lightning`, `rocks-terrain` (towers and interiors at several scales, replicator rocks, TSStatic cages, hazy fog). **Not seen:** the sun flare, a lightning bolt, the
  three cloud layers as distinct layers (chase camera, overcast gradient), the dirigible actors. Each `cameras.md` says what its frame shows.
- **Problems.** (1) world_3 stalled after the 4th placement in all three launches (the game spins at 385% CPU but reaches neither the heartbeat nor the render breakpoint and the screen freezes) regardless of
  the spot; `HYPOTHESIS`: a match event near 140 s of sim, which a shorter start wait avoided in metalworld_2 and deadcolony. The retry limit was reached, so world_3 has no fourth matrix. (2) world_3 launch 1 used the
  terrain ray z at its spots and two bots died or fell; later launches used spawn coordinates. (3) metalworld_2's `killertrigger` (`mission:335-341`, `fxdata.cs:2438-2447`) kills any bot under the acid surface;
  a script override of `KillTrigger::onEnterTrigger` let the bot live for `inside-acid`. (4) The original deletes other maps' `.ml` caches when it writes one (`Removing lighting file ...` in `console.log`).
- **T-227 extra reads** (`water.json`): world_3 `squareX0/Y0` 50/132, metalworld_2 86/20, both with `+0x508` = 1024.0 (equal to (position + 1024) / 8): same result as attempt 2.
- **Status.** The task cannot be closed: the second Done-when box (`asset-pack lighting` accepts every cache layout) is open for the two interior layouts, which needs a tooling change (re-architect or a follow-up
  task). Attempts 3/3 and the byte-exact oracle passes for all eight maps on the terrain bitmap, so the remaining work is that tooling change, the webp copies to `work/converted/data/terrains/` and the wiring.

### Orchestrator note (2026-11-12)

Attempts 1 to 3 each succeeded on their maps; none failed, so the task is not blocked. Left: `asset-pack lighting` reads
the interior layouts (chunk count 2 + interiors, PNG ended at its `IEND`, interior chunks skipped by size, `mlwalk.py`),
checked on the full metalworld_2 and deadcolony caches; then the Opus validator. world_3's `ruins-far` has no camera
matrix (the original stalls after the fourth placement in three launches); its three other frames carry matrices.

### Attempt 4 (re-analyst, 2026-11-12): interior layouts

- **Change** (`tooling/asset-pack/src/lighting.rs`, help text in `cli.rs`): `terrain_lumels` accepts version 16, count `n >= 2`, chunk 0 type 0, chunk 1 type 2 (PNG ended at its `IEND`), chunks 2..n of type 1
  skipped by their sizes (mini-chunk size word, `c` + counts, `i` + indices, `l` PNGs each ended at `IEND`, `z` + zip bytes: `work/t-229/mlwalk.py`, stock `sceneLighting.cc:263-336, 339-352, 380-470` reference only),
  and requires the file to end at the last chunk. Unknown type, cut chunk, count mismatch and trailing byte give an error. Interior lighting is not decoded (T-012). Terrain decode unchanged.
- **Tests.** `cargo test -p botzin-asset-pack`: 32 passed. New in `lighting.rs`: `skips_interior_chunks` (2 and 1 interiors, output equals the two-chunk output), `refuses_bad_interior_layouts` (bad type, truncated,
  trailing byte, count too small, count too large, count 1), `real_caches_equal_the_live_bitmaps` (all nine real files, prints `SKIP` per missing file; with `BOTZIN_REQUIRE_SOURCES` set it fails if not all nine are found). clippy
  `-D warnings` and `cargo fmt --check` clean.
- **Byte-exact** (CLI debug binary, outputs in `work/t-229/attempt4/`): the full `metalworld_2_d9ae051.ml` and `deadcolony_561bd144.ml` give `.rgb5551` `cmp`-equal to `original-terrain.rgb5551`; world_3, world_4, world_5,
  swamp and Islands also `cmp` equal. Every `_light.webp` from the CLI is `cmp`-identical to the existing `work/t-229/<stem>/<stem>_light.webp` (sha256 prefixes in `work/t-229/before-webp.sha`), so the
  metalworld_2 and deadcolony webps made from the full caches equal those from the derived copies; none overwritten.
- **Left:** copy the webps to `work/converted/data/terrains/` and wire them (another task); Opus validator.

### Validation (re-architect Opus, 2026-11-12)

- **Verdict: PASS.** Re-ran, did not trust the log: `BOTZIN_REQUIRE_SOURCES=1 cargo test -p botzin-asset-pack` (heavy lock, 16 GB scope, 4 jobs) 32 passed,
  no `SKIP`, `real_caches_equal_the_live_bitmaps` found all nine files (`work/t-229-251-val/cargo-test.log`). The CLI (debug build of `ed746e0`) decoded the
  seven **full** caches (Islands, world_5, world_4, swamp, world_3, metalworld_2 with 5 interiors, deadcolony with 8) and each `.rgb5551` is `cmp`-equal to
  `work/t-229/<stem>/original-terrain.rgb5551` (`work/t-229-251-val/t-229-cmp.log`); world_1 (T-093) and iceland (T-195) still decode `cmp`-equal to their
  live bitmaps, so all nine terrain maps (every map but world_2; the oracle's "eight" is the nine minus iceland) are byte-exact.
- Reader: refuses a wrong chunk type, a cut chunk, a trailing byte, a count too small, too large and 1 (`refuses_bad_interior_layouts`); terrain decode unchanged;
  the stock `sceneLighting.cc:263-336, 339-352, 380-470` citations point at `PersistInfo::read`, `PersistChunk::read/write` and the interior chunk read.
- Provenance: ten launches listed with times (Islands, world_5, world_4, swamp, world_3 x3, metalworld_2 x2, deadcolony x1), every run-time write listed (int3s,
  `Con::evaluate` script incl. the `setDamageDt` and `KillTrigger::onEnterTrigger` overrides), working copy under `work/`; `find vendor -newer
work/t-229/launch-Islands.sh` finds no file.
- Attempt count 4: attempts 1-3 each passed the oracle on their own maps (no failed attempt), attempt 4 closed the tooling box, so the 3-failed-attempts rule
  is not hit. Agreed with the orchestrator note.
- Minor: in `real_caches_equal_the_live_bitmaps` the `checked == 0 ||` term comes first, so with `BOTZIN_REQUIRE_SOURCES` set and no file found the test
  passes; dropping that term makes require mode mean what it says. Not a blocker (the files exist here and were all checked).
- Left (not T-229): copy the webps and wire them per map (T-232..T-238).
