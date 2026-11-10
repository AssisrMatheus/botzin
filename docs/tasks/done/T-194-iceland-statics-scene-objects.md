# T-194: Woodbridge statics and the dirigible8 movie on `iceland`

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the three `TSStatic` bridges (`I:376-414`) and `Movie(dirigible8)` (`I:659-676`, `dirigible8.json`) draw on `iceland` from the map data, the Movie rule is the recovered `Actor::advanceTime` one (`scene-objects.md`), the two `outdoorflash` shapes sit at their positions, and a viewed frame shows the bridges and blimp in place; `world_1` frames unchanged.
- **Attempts:** 1/3
- **Depends on:** T-193, T-192

## Objective

Scenery of the snow map.

## Done when

- [x] The oracle passes (unit part and viewed frame; suites are the orchestrator's)
- [x] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- `WORLD_1_STATIC_SHAPES`, `WORLD_1_MOVIE` (`world-scene-objects.ts:7,53`) and `match-scene-objects.ts:50-51,173-331` become map data.
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

## Questions

## Attempt log

### Attempt 1 (2026-11-09)

- **Tried:** `readMapEnvironment` now reads the `Movie` (with its `MoviePivot` and single `Actor`) and every
  `StaticShape` as typed values (`map-environment.ts`). New `renderer/map-scenery.ts`: `sceneryOf` resolves datablocks
  through cited tables (`DirigibleActorData` -> `scene/dirigible.dts`, `fxdata.cs:69`; `outdoorflash` -> `scene/outdoor.dts`,
  `fxdata.cs:87`) and refuses unknown ones or `autoPlay 0`; `movieJsonRoute` maps `Movie.fileName` to
  `/movies/<stem>.json`; `movieScriptEvents` reads the movie's `enableEmitter` and `PlayAudio(_, SFX_Dirigible)` script
  keys. `createMatchSceneObjects(assets, scenery = WORLD_1_SCENERY)` and `loadMatchSceneObjects` take the map's scenery;
  `hasWiredScenery` is removed. `match-engine.ts` (small edits): `sceneryOf(mapEnvironment)`, and the engine loop's delay
  comes from the movie (`engineSoundDelayMs`; world_1 128 ms as before, iceland 32 ms). `astro.config.mjs` serves
  `/movies/(dirigible2|dirigible8).json`. The bridges were already drawn by `loadMatchStatics` (T-193).
- **Checks:** new `map-scenery.test.ts` (8): world_1 from the content equals `WORLD_1_MOVIE`/`WORLD_1_STATIC_SHAPES`;
  iceland equals `I:659-676`, `I:702`, `I:733` re-read from the `.mis`; dirigible2's script keys give the T-110 constants
  (96/64/32 ms, 128 ms), dirigible8's give 0/0/0 and 32 ms; the Rust movie puts the blimp at pivot plus key at all nine
  key ticks and repeats one loop later; the scene places `dirigible8` and both panels at iceland's transforms.
  `bun test src/renderer src/match`: 422 pass, 1 fail (`loaded-world.test.ts`, agent-browser not on PATH; passes with
  `node_modules/.bin` on PATH). `tsc --noEmit`, `pnpm lint` (game) and Prettier clean. `e2e/classic.ts --rows 2`: PASS,
  41 audit and pipeline checks (`work/t-194/classic-row2.txt`). No change to `update()` (no per-frame allocation added).
- **Frames:** `work/t-194/frames/iceland-view-0.png` (held at 28.8 s, tick 900): the woodbridge bridges in front, the
  `BOTZIN!!!` blimp with its three smoke trails at `(-28.8, -88.8, 114.1)` = pivot + key; `iceland-view-1.png`,
  `-view-2.png`: both `outdoorflash` panels. Debug seam `sceneObjects()` in `iceland.objects.json` (no failure,
  2982 particles). Compared with `work/t-185/original/frames/snow_rock-real.png`: the original shows a panel's green
  light rays upper right in that area; same shapes. The pale box right of the blimp is the flare quad (T-199).
- **First capture failed** with "the simulation refused to start (code 1)": T-198's content was ahead of the sim WASM;
  recaptured after its rebuild (`bun test src/match` 146 pass).
- **Oracle:** unit part PASS, frame viewed. **READY FOR SUITES.**

- **Orchestrator review (2026-11-09): PASS.** Suites (`work/s-0109n/`): Classic 10/10, e2e exit 0 (54 frames, 99.3 KB), MVP 7/7 twice, presets PASS, `waiting-camera` 6/6, lint and format exit 0; typecheck first failed on a T-198 rustdoc link to a private item, fixed, then typecheck and test exit 0 (`completion2-*.log`). Done.
