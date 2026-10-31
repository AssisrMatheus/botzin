# T-110: The `BOTZIN` blimp and other missing world_1 scene objects

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) every renderable object `world_1.mis` places (or that the client spawns at match start,
  such as the ambient dirigible movie decoded in T-013's `.mv` research) is listed against the port's scene with zero
  missing, by a test; (2) the `BOTZIN` blimp is rendered and moves along its recorded `.mv` path with cited timing
  (`docs/research/asset-formats.md`, `.mv`); (3) an agent that did not write the change compares the port with the
  original at a T-028 or T-087 reference camera and records "matches" for the objects; (4) `pnpm --filter @botzin/game
test` and `test:e2e` pass.
- **Attempts:** 2/3
- **Depends on:** T-097 (statics), T-013 (`.mv` format).

## Objective

T-028's visual review: the `BOTZIN` blimp and other scene objects visible in the original are missing in the port.

## Done when

- [ ] Object list test zero missing; blimp on its path; review recorded; tests pass

## Notes / evidence

`docs/tasks/done/T-028-bot12-visual-parity.md` ("Visual review"), `docs/research/asset-formats.md` (`.mv`).

## Questions

## Attempt log

### Attempt 1: 2026-10-31, re-analyst (Sonnet), list, blimp, outdoorflash shapes

- **Tried:** (1) Listed all 17 classes `world_1.mis` places and classified each with evidence (`docs/research/scene-objects.md`; test `apps/game/src/renderer/scene-objects.test.ts`, 7 tests: the class list, coverage, constants against the mission and `fxdata.cs`, the scene's placements on a probe point through the engine's transform order, the ambient clip, pose axes). (2) Recovered the movie rule from the binary: `Actor::advanceTime` `bin:0x473790`, key lookup `bin:0x4730a0`, stock Catmull-Rom (`bin:0x5a5f50`), stock `QuatF::interpolate` (`bin:0x5aa7b0`), stock `setMatrix` (`bin:0x5aa590`), `pivot * key` at `bin:0x473b6c`, loop `length << 5` with `time - end` (`bin:0x473d8e`); playback starts through the script `Movie::play` from `onGameRunning` (`script:base/server/fxdata.cs:2412`, `game.cs:390`), which settles three `HYPOTHESIS` labels of T-013. (3) Built `packages/movie` (Rust, WebAssembly) for that rule, `asset-headers movie` (the `.mv` to JSON), `match-scene-objects.ts` (the blimp, two `outdoorflash` shapes with their `ambient` clip, material fixes: unlit to node materials, additive blend per `tsMesh.cc:849`), the dev routes in `astro.config.mjs`, a `match.sceneObjects()` and `match.sceneTime()` seam. (4) Captured the port at the T-087 camera (`work/t-110/port-t087-19s.png`) and at the T-028 pose 1 camera at seven times (`work/t-110/port-t028-pose1-<s>s.png`).
- **Missing objects found:** the `BOTZIN` blimp (`Movie`/`Actor`, added), the two `outdoorflash` `StaticShape`s (added; T-097 had wrongly called them not drawn), the dirigible's smoke trail (a particle emitter; not added, the port has no particle system), the `fxSunLight` lens flare (not added). Every other class is evidenced as not drawn in play (markers, audio emitters, trigger, mission area: stock source, `HYPOTHESIS` for Botzin's trigger).
- **Oracle:** (1) `bun test src/renderer/scene-objects.test.ts` PASS, with the single listed gap `fxSunLight`: the test asserts the gap list equals exactly `['fxSunLight']`, so "zero missing" is not met until the flare or evidence that the original does not draw it exists; (2) PASS for the path: `packages/movie` tests (9 keys replayed, loop, independent spline check), blimp visible and moving in the captures, nose-first (all 8 distinct keys have heading opposite velocity, and the original frame agrees); (3) NOT DONE: needs an independent agent to compare the captures with `work/t-028/run/stop-6.png` and the T-087 frame; (4) `pnpm --filter @botzin/game test` PASS (185 plus the 7 new). `test:e2e`: the first run failed the inspector's "frame reads back deterministically" check, because the blimp moved between readbacks; fixed by running `sceneObjects.update(seconds)` in `match.capture(seconds)`, after which that check and the real-time check pass (`work/t-110/e2e.log`). The last run still fails two checks that are not this task's: `[dev] console is empty` (a `[vite] hot updated: /src/shell/Game.tsx` debug line, another agent saving that file during the run) and `[dev] animation: the image thread selects ... states seen [... "moving"]` (`imageClip: null` in `moving`, T-106's concurrent weapon-state work). `pnpm lint`, `pnpm typecheck`, `pnpm test` PASS; `pnpm format:check` fails only on `docs/research/sky-water.md`, which another task is editing.
- **Learned:** the dirigible flies with its -Y end first (the engines are at +Y); the original starts the path at `onGameRunning`, the port at its first draw (`HYPOTHESIS` close enough); the shape has no sequences, so its `ambient` script key is a no-op. A converted `KHR_materials_unlit` material arrives as a non-node `MeshBasicMaterial`, which `loaded-world.test.ts` rejects; the scene objects convert it.
- **Next:** (a) an independent reviewer compares the captures (blimp position at the original's movie time is unknown; the heading, size, texture and the panel are comparable); (b) a particle-system task (smoke trail first; explosions and splashes will need it), Rust for the emitter rules and TypeScript for drawing; (c) a flare task for `fxSunLight` (stock `fxSunLight.cc`, 2172 lines) or evidence that Botzin's build does not draw it; (d) the engine sound of the blimp (`PlayAudio`, `rockets_loop.ogg`).

### Attempt 2: 2026-10-31, re-analyst (Sonnet), sun flare, smoke trail, engine sound

- **Tried:** (1) `fxSunLight` is stock (`vendor/tge14/$HWNDPARENT/engine/game/fx/fxSunLight.cc`); read the binary's `renderObject` `bin:0x5004e0`, `prepRenderImage` `bin:0x4ff320`, `TestLOS` `bin:0x5001a0` and `getAnglesFromVector` `bin:0x5a45c0` and found them equal to stock, including the engine's pitch quirk (`atan(|z| / max(|x|, |y|))`, so the flare sits at 28.3 degrees for the mission's sun at 25). The mission's datablock animates only brightness (keys `AZA`, 0.1 to 0.8 to 0.1 over 10 s). In third person (`$firstPerson = 0`, `FlareTP 0`) only the remote flare shows (depth tested, never faded); the local one needs first person. (2) Particles: `particleEngine.cc` is stock; read how `Actor` emits from the disassembly of the vtable slot `bin:0x472900` (`advanceTime`; Ghidra had not made it a function): per enabled slot, node world position and Y axis, `emitParticles(pos, true, axis, vel, (U32)(dt * 1000))`, as `ShapeBase::updateImageAnimation` (`shapeImage.cc:1779`). `enableEmitter` is `bin:0x472330` -> `bin:0x471c10` (flag at `Actor+0x774+slot`). (3) The sound is `ShapeBase::playAudio` (`PlayAudio(0, SFX_Dirigible)` at movie tick 4), a looping 3D `AudioActorHalfLooping3d` source (ref 50, max 100) that follows the actor. (4) Built: Rust in `packages/movie` (`flare.rs`, `particles.rs`, `effects_ffi.rs`: stock `MRandomLCG` seed 1, `loadParameters`, `emitParticles`, `addParticle`, `updateSingleParticle`, six-channel flare animation, 11 new unit tests); TypeScript `movie-wasm.ts` (`createParticles`, `createFlare`), `renderer/world-effects.ts` (datablock constants, cited), `sun-flare.ts`, `smoke-trail.ts` (one instanced draw, pool of 4096), wiring in `match-scene-objects.ts` and `match-engine.ts`, `audio/match-audio.ts` `trackLoop` with `SFX_Dirigible` in `audio-table.ts`; two dev routes (`corona.webp`, `smoke2.webp`) in `astro.config.mjs`.
- **Oracle:** (1) the list test (`scene-objects.test.ts`) now reaches zero missing: `fxSunLight` is covered by `sun-flare.ts` and `KNOWN_GAPS` is empty; `effects.test.ts` (10 tests) checks the flare and smoke constants against the decompiled mission and `fxdata.cs`, the movie keys, the engine nodes through the real glTF, the Rust rules through the real WebAssembly (flare brightness 0.1, 0.45, 0.8, 0.45, 0.1 at 0, 2.5, 5, 7.5, 10 s; about 3000 particles at rest, none before the slot is enabled, each within 1.5 m of an engine) and the scene wiring on fake rules. (2) unchanged from attempt 1 (PASS). (3) NOT DONE (the independent comparison was out of scope). (4) `pnpm --filter @botzin/game test` PASS (199); `test:e2e` PASS (108 checks, `work/t-110/attempt2/e2e.log`; one earlier run failed `match: real time drives the fixed 32 ms loop` at machine load 16, the check is load sensitive, and the audio loop-count check until `e2e/audio.ts` counted the blimp's loop); `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test` PASS; `pnpm --filter @botzin/movie test` PASS (18 native tests; the WebAssembly run is part of `pnpm test`).
- **Learned:** the T-087 and T-028 pose 1 cameras do not look toward the sun (azimuth 240), so the flare is not in their frames; the port frame that faces the sun (`work/t-110/attempt2/port-sun-view-19.2s.png`) shows the corona, the blimp, its exhaust streaks (the pale streak of the original's `work/t-028/run/stop-6.png`) and a panel. `sRGBTransferEOTF` output needs `toneMapped = false` like the water. The e2e material audit (T-084) hard-codes the owners that are not fogged or custom (`sky:box`, `sky:bans`, `water:River`) and the audio check hard-codes the loop count; both needed the new effect owners and the blimp loop.
- **Files outside the brief's list I had to touch:** `apps/game/astro.config.mjs` (two dev texture routes), `apps/game/e2e/materials.ts` (`sunFlare` and `smokeTrail` join the unfogged owners; each is still required to exist as a node material with a TSL graph), `apps/game/e2e/audio.ts` (the loop count is emitters + music + the blimp; a new check that the blimp loop is a looping inverse panner at ref 50, max 100; `rockets_loop.ogg` in the file list), `docs/glossary.md`, `docs/research/index.md`, `docs/progress.md`, `docs/handoff/`. These e2e edits widen allow-lists for new objects and add a check; none loosens a tolerance.
- **Next:** (a) an independent reviewer compares `work/t-110/attempt2/` captures with the original at a T-028 or T-087 camera, and records "matches" for the objects (oracle part 3); a frame of the original facing the sun would settle the flare's size and the blend space; (b) the original's movie time at a given frame (the blimp's and trail's place); (c) first-person camera would need the local flare (the Rust fade is already ported).

## Independent review (2026-10-31, re-architect, Opus; wrote none of the change)

**Verdict: PASS for Oracle item (3). The task can close. Item (4) is backed by the orchestrator's last `test:e2e` run,
which passed on a quiet host.**

Compared with the Read tool. The original frames are `work/t-087/original/sky-water.png`, which is the T-028 pose 1
camera (skull, panel and bridge framed the same as the port's `port-t028-pose1-*`), and `work/t-028/run/stop-6.png`,
which uses another camera and has no port capture at it. The port frames are `work/t-110/attempt2/port-t028-pose1-{0..36}s.png`,
`port-t087-19s.png` and `port-sun-view-19.2s.png`.

- **Blimp present and shape:** matches. The port shows the same dirigible: grey hull, the black `BOTZIN!!!` banner in
  red letters, rear fins and engines, the hanging gondola, and the red nose cone with its antenna. It is in view at 12 s
  and 18 s and out of view at 0, 6, 24, 30 and 36 s, as a looping path would put it.
- **Size:** matches. The body is about 110 px wide at 12 s in the port and about 125 px in `sky-water.png`, with the
  blimp at nearly the same screen place (port about x 390, y 270; original about x 290, y 260). At 18 s it is nearer
  and larger (about 150 px), which is consistent with its path. The original's movie time is unknown, so I judged the
  position along the path loosely, as briefed.
- **Heading:** matches. In both original frames and in every port frame that shows the blimp, it flies nose (-Y end)
  first, with the engines and the trail behind it.
- **Smoke trail:** matches in look. Both show two or three long, thin, pale-white streaks that start at the rear engines
  and trail opposite the heading, with similar length relative to the hull. Matching particle for particle is not
  expected (attempt 2, shared `sgRandom`).
- **`outdoorflash` panels:** match. At pose 1 the panel sits at the same place and size (frame about x 15 to 155,
  y 230 to 310) in both. The original's panel is mostly behind the translucent score panel, so its face texture cannot
  be compared there. `port-sun-view` shows its "Green Land Studios" face, which agrees with the shape's texture.
- **Sun flare:** not comparable, and **no original sun-facing frame is needed to close.** Neither reference camera faces
  the sun (azimuth 240), so the flare is absent from both the original and the port frames at those cameras, which
  matches. The flare's rule comes from the binary (`bin:0x5004e0`, `bin:0x4ff320`, `bin:0x5001a0`; equal to stock). Its
  on-screen size and blend look in `port-sun-view-19.2s.png` (a soft corona) remain `HYPOTHESIS` until an original
  frame facing the sun exists. Optional follow-up: capture that frame in the original (third person, `FlareTP 0`) and
  compare it.

**Shared e2e edits (reviewed and kept unchanged):**

- `apps/game/e2e/materials.ts`: adding `sunFlare` and `smokeTrail` to `ENVIRONMENT_OWNERS` is kept. For the flare the
  evidence is binary-level: `renderObject` `bin:0x5004e0` was read and is equal to stock `fxSunLight.cc`, which sets no
  fog. For the smoke, stock `particleEngine.cc` `ParticleEmitter::renderObject` (line 910 on) sets additive blend, no
  depth write and no fog; I grepped it and found no fog or haze. Botzin's own particle `renderObject` is not cited by
  address, so "unfogged smoke in Botzin" stays `HYPOTHESIS` on the stock-equality claim. The original's distant trail is
  bright white, which is consistent with no fog. The check does not get weaker in a way that matters: only those two
  owner names are exempt from the fog rule, each must still exist exactly once as a `MeshBasicNodeMaterial` with a TSL
  graph at tick 0 and in flight, and every other material must still be fogged.
- `apps/game/e2e/audio.ts`: kept. The loop count is still exact: emitters plus music plus 1, instead of a looser
  `>=`. The new check pins exactly one `levels/rockets_loop.ogg` loop through an inverse panner at ref 50, max 100,
  gain 1. I verified this against `script:base/server/audioProfiles.cs:69-76` (`AudioActorHalfLooping3d`) and
  `:132-137` (`SFX_Dirigible`), and against the movie's tick-4 key `$ThisActor.PlayAudio(0,SFX_Dirigible);` in
  `work/converted/data/movies/dirigible2.json`. The profile's `volume = "0.5"` is ignored because stock `AudioProfile`
  has no such field; that is `HYPOTHESIS` for Botzin and already labelled in `docs/research/scene-objects.md`.

## Closed (2026-10-31, orchestrator)

PASS: list test zero missing; independent review "matches" (blimp, smoke, outdoorflash panels at the T-087/T-028
cameras); the worker's e2e edits kept by the reviewer (flare no-fog cited `bin:0x5004e0`; audio loop pinned to
`audioProfiles.cs:69-76,132-137`); `test:e2e` PASS on a quiet host. Open as `HYPOTHESIS`: flare size/blend (no
sun-facing original frame) and Botzin's own particle render address.
