# T-229: Each map's terrain lightmap from the original's `.ml` cache

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when, for each of the eight remaining terrain maps that have a `TerrainBlock` (all but `world_2`), the
  original's `<stem>_<hash>.ml` cache is captured from one load of the mission under Proton (`flock work/.proton.lock`),
  decoded by `asset-pack lighting` and checked byte for byte against the original's live terrain bitmap, as T-195 did for
  iceland; provenance per map in `work/t-229/`.
- **Attempts:** 2/3
- **Depends on:** owner approval of the Proton launches (T-223 Questions)

## Objective

Produce the baked terrain light of every remaining map from the original, not a guess (the port draws the neutral
lumel until then). Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [ ] One load per mission of the original, its `.ml` written (Islands and world_5 done, attempt 1; world_4 and swamp done, attempt 2; world_3, metalworld_2, deadcolony remain)
- [ ] `asset-pack lighting` accepts each cache layout (refuses unknown ones) (accepts Islands, world_5, world_4 and swamp unchanged)
- [ ] Byte-exact check per map (T-195 method, `research/world-lighting.md`) (Islands PASS, world_5 PASS, world_4 PASS, swamp PASS)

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
