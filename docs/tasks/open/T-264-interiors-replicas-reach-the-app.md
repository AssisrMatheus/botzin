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
