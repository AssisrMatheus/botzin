# T-264: Interiors and replicated shapes reach the browser app

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `asset-pack build --mission <stem>` converts each placed interior with `dif-to-gltf` (T-012) and
  each replicator shape, and reports them converted (no `waiting` rows), and writes the mission's movie JSON (T-262);
  (2) the dev routes serve them; (3) the shell's shape blob (`apps/game/src/match/shape-blob.ts`) carries every interior
  `.dif` and replicator `.dts` the content names, so the sim gets its collision data (T-228, T-230); (4) the renderer
  draws each `InteriorInstance` (position, rotation, scale) and the replicated shapes, allocation-free and released on
  restart; (5) `?map=metalworld_2` and `?map=deadcolony` load without errors, a frame of each viewed; world_1 and iceland
  unchanged (Classic).
- **Attempts:** 1/3
- **Depends on:** T-012, T-228, T-230 (done or landed)

## Objective

The interior maps parse, place and collide in the sim, but the app never receives their files: `shape-blob.ts` and the dev
routes name only `scene/` shapes (T-228 and T-230 validations), asset-pack reports DIF rows `waiting` (T-240) and movie
JSON is a manual step (T-262).

## Done when

- [x] asset-pack converts interiors and replicator shapes; writes movie JSON
- [x] Dev routes serve them
- [x] Shape blob carries them
- [x] Renderer draws interiors and replicas
- [x] metalworld_2 and deadcolony load; frames viewed; Classic unchanged

## Notes / evidence

- T-012 (`tooling/dif-to-gltf`), T-228 (interior collision, schema v8), T-230 (replicators, schema v9), T-240, T-262.
- Interior lighting (the `.ml` interior chunks) is out of scope here; note what the renderer does without it.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Approach.** (1) `asset-pack`: interiors go through `dif-to-gltf` to `data/interiors/<path>.glb` (new `InteriorTool`/`DifToGltf` seam in
  `produce.rs`; structure and embedded PNG/JPEG decode checked by `check_interior_glb`; `dif-to-gltf verify --only <name.dif>`, a new option,
  reads the surface count back per interior); movies go through `asset-headers movie` (same command as a hand run, so the JSON is identical
  by construction) to `data/movies/<name>.json`. Replicator shapes were already planned and converted (`rocks/Rock1`, `Little_Rocks`).
  (2) Dev routes (`apps/game/astro.config.mjs`): `/interiors/<path>.dif|.glb`, and every shape route finds files ignoring case (the content
  names `Rocks/Rock1/rock1.dts`, the install folder is `rocks`). (3) `shape-blob.ts`: `blobShapeKeys` (statics, then interiors, then
  replicators, as `sim-derive` `blob_keys`) and `blobKeyUrl`. (4) Renderer: `match-interiors.ts` (one holder per `InteriorInstance`,
  `placeStatic`, shared geometry, `dispose` frees it), `match-replicas.ts` (replicator models, one instanced draw built from
  `session.replicas()` on the first start, freed on engine dispose), minimal `match-engine.ts` hunks. (5) Found on the way: `match-statics`
  refused `Rubble/ChunkOBars/chunkobars.dts` (deadcolony's statics, not under `scene/`): `SHAPE_FILE` now accepts any `\w` path, as the routes do.
- **Results.**
  1. PASS. `asset-pack build` of eight missions plus world_1 into a fresh folder (`work/t-264/fresh`, `fresh.log`): `PASS ... 207 assets ... 0 waiting,
0 missing; 185 TSStatic objects match`; the six interiors of metalworld_2 and deadcolony `converted` (`1 meshes, 12/12 materials textured, ... verify
1 file(s), 0 failed`); the eight movies written. Including `world_2` makes the verdict `FAIL` only because the content pack has no `world_2` (T-239).
  2. PASS. Routes serve `.dif` and `.glb` (both maps load them).
  3. PASS. The blob carries the `.dif` and replicator `.dts` keys: both maps start, so the sim parsed them (`bun test src/match/shape-blob.test.ts`).
  4. PASS for the draw; unit tests `match-interiors.test.ts`, `match-replicas.test.ts` (placement equals `placeStatic`, shared geometry, dispose frees
     it once). Restart: the replica draw is built once and kept; I did not run the memory row for these maps (Classic row 9 is world_1).
  5. PASS. `?map=metalworld_2` and `?map=deadcolony` load with no console error (`work/t-264/frames/capture-*.json`, `errors: []`). Frames viewed:
     `work/t-264/frames/metalworld_2-platform-pier.png` (the grating deck of platform.dif, the gantry and pier in green haze, bot on the deck),
     `work/t-264/frames/deadcolony-bdd-flare.png` (the bdd tower with pipes at scale .7, terrain, rocks from the replicator; compare the original's
     `work/t-229/deadcolony/frames/bdd-flare.png`), `deadcolony-bdb-lightning.png` (bdb and a second tower with the rust tank, LittleRocks at left),
     `metalworld_2-platform-far.png`. Classic: see below.
     T-262: movie JSON byte-identical to `asset-headers movie` for dirigible2/4/5/7 (`cmp`, `fresh.log`, `build.log`).
- **Interior lighting gap (proposed task).** Interiors draw with the scene's shape lighting (`convertNodeMaterials` kind `static`: sun and ambient,
  no lightmaps) and fog per fragment like the terrain. The original lights an interior from the `.ml` interior chunks (`lighting.rs` skips them) and fogs
  per interior vertex. Proposed: **decode the `.ml` interior chunks and apply them as a second UV set or vertex colour** (the converter writes
  `_SURFACE` per vertex for that), and check interior fog against `Interior::render`. Also: the `.glb` textures are the install's PNG/JPEG
  (INV-ASSETS-001 allows originals; a KTX2 pass would cut size: platform.glb 1.8 MB, bda 3.5 MB); net-room sessions do not draw replicas (`createNetSession` has no `replicas()`); replicas use the largest detail level and per-fragment fog (T-230 notes).
- **Classic (item 5, world_1 and iceland unchanged).** `bun run e2e/classic.ts` on the tree with this change (`work/t-264/classic.log`): 10/10 rows
  PASS. Row 1 reads 0 LSB against the golden (the T-112 re-bless had landed by then; the run on HEAD before my change,
  `work/t-112/classic.log`, had row 1 at 141/142 LSB for the terrain change alone, rows 2 to 10 PASS with identical row 7 ratios
  and row 9 counters `programsSize 346997 | 347016 | 347016 | 347016`), so the change adds no pixel or counter difference to world_1.

### Validation (re-architect Opus, 2026-11-12)

**PASS** (all five items re-run on HEAD `a3825c2`; evidence `work/t-264-val/`).

1. PASS. Fresh-folder `asset-pack build` of world_1, iceland, Islands, metalworld_2, deadcolony, swamp, world_3, world_4, world_5
   into `work/t-264-val/fresh` (heavy lock, `fresh.sh`, `fresh.log`): `PASS asset-pack: 207 assets ... 0 waiting (none), 1 absent
from the install, 0 missing; 185 TSStatic objects match` (the absent row is `fps/data/skies/sunset_0007`, missing from the install
   too). The six interiors `converted` with `dif-to-gltf verify: 1 file(s), 0 failed`; asset-pack rejects a `0 file(s)` verify
   (`produce.rs:479`). Replicator shapes `rocks/Rock1`, `rocks/Little_Rocks` converted, Khronos validator PASS. `git show --numstat a3825c2`
   adds no binary file.
2. PASS. `devroutes.log`: `/__dev/interiors/<path>.glb|.dif` serve 200 (case-insensitive, `BUILDINGS/Platform/PLATFORM.dif` too),
   `/__dev/shapes/Rocks/Rock1/rock1.dts` 200. Path traversal: raw `..`, `%2e%2e` and `%2f` attempts on the interior, shape and model routes
   all 404 (`curl --path-as-is`); the route patterns allow `\w` segments only, so `findIgnoringCase` never sees `..`.
3. PASS. `blobShapeKeys` (statics, interiors, replicators, first occurrence kept) matches `blob_keys` in
   `tooling/sim-derive/src/docs.rs:113` line for line; `bun test` of the four touched test files 25/25. The sim fails a start on a missing
   key (`StaticsError::MissingInterior`, `statics_world.rs:299`; `MissingShape`, `replicator.rs:540`), and both maps reach `ready`.
4. PASS. Scratch harness `work/t-264-val/restart-map.ts` (pattern of `work/t-225-val/`; the stock restart check still opens world_1 only):
   the eight deadcolony interiors' `interiors()` placement equals the `deadcolony.mis:429-485` numbers under the statics' convention, max
   error 2.2e-16, rotations 90.5273 and 177.617 included. deadcolony restarts 1 to 3 equal on every counter (`restart-deadcolony.log`, PASS;
   first start to restart 1 is the usual +6 uniform buffers). metalworld_2 (`restart-metalworld_2.log`, `restart-diag-metalworld_2.log`,
   5 restarts): restart 1 to 2 gains 6 uniform buffers, all of them `playerdts/bodymesh-Detail12` and `Detail18` render objects (bot detail
   levels drawn for the first time). Restarts 2 to 5 are equal on every key. No interior or replica counter moves after restart 1, so this
   step does not come from T-264 (finding below). Tree: the restart runs (05:28 to 05:31) picked up T-235's uncommitted lightning edits
   (written at 05:27:13: `match-engine.ts` lightning hunks, `lightning.ts`, `sim-wasm.ts`, and a sim WASM rebuilt at 05:27:36). Every
   T-264 file (`match-interiors.ts`, `match-replicas.ts`, `shape-blob.ts`, `astro.config.mjs`) was identical to HEAD. The captures, the
   dev-route probe and Classic all finished on a clean HEAD tree, the last one by 05:27:13.
5. PASS. `capture.ts` copy, one shot per map: `frames/metalworld_2-platform-pier.png` and `frames/deadcolony-bdd-flare.png`, both with
   page errors `[]` and no error or warning console entries. Viewed against `work/t-229/<stem>/frames/` (same names): platform deck, railing
   and pier in the haze, and the bdd tower, pipe arch and replicated rocks, all in the original's places. The interiors draw brighter
   than the original because the `.ml` lightmaps are not applied (known gap). Classic on HEAD (`classic.log`): 10/10 PASS, row 1 at 0 LSB,
   row 9 `programsSize 346997 | 347016 | 347016 | 347016`.

Findings: (a) metalworld_2 bot detail levels warm up at restart 2 (+6 uniform buffers, then flat); proposed **"Warm every bot detail level
before the first restart on every map"** (T-257 did this for the shadow pass). (b) In both frames the port's bot faces the camera
(HUD direction 234.0) while the original's faces away (53.9). The capture's yaw and the original's heading differ by 180 degrees, so this
is a capture-record issue, not T-264's. (c) The `.ml` interior lighting task the attempt proposed still needs filing.
