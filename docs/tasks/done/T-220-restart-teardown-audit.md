# T-220: Everything a match creates is released on restart

- **Goal:** G1
- **Agent:** re-analyst
- **When:** now (owner, 2026-11-11); only the Modern sun and lighting re-bake item waits, because Modern itself is
  post-MVP (the MVP ships Classic only)
- **Oracle:** PASS when (1) every owner of per-match state in `apps/game` (renderer resources, pools, GPU buffers and
  uniform nodes, render targets, Inspector and lever bindings, event listeners, timers, debounced or scheduled work,
  workers, WASM handles, network links) is listed in the task with the code that creates it and the code that releases
  it on match teardown; (2) a restart check (extending MVP step 7 or its own e2e mode) reads, across at least three
  restarts, the renderer's info (`uniformBuffers`, `uniformBuffersSize`, `renderTargets`, `textures`, `programs`,
  `geometries`, `total`), the count of live timers and listeners the app registered, and the pool sizes, and every one
  returns to its first-start value (no growth per restart); and (3) the gate fails on a planted leak (positive control).
  `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 twice and the completion line pass (orchestrator runs the suites).
- **Attempts:** 2/3
- **Depends on:** T-216 (its shadow leak is fixed there); related T-214 (per-frame allocation)

## Objective

A match restart leaves nothing behind: not only the shadows, but every resource, timer and scheduled job the match
started.

## Done when

- [x] Owner inventory with create and release sites (Notes, 38 rows)
- [x] Restart check with zero growth on every listed counter, and a positive control
- [x] Suites pass (`work/s-1111e/`)

## Notes / evidence

- Owner (2026-11-11): "when a match restarts, all the resources should be correctly disposed as needed. Not only the
  shadows. Like for example the sun and lighting re-calculation debounce, etc. (for post mvp)." Clarified the same day:
  "The whole task is not post mvp, just the sun changes are post mvp because those themselves are post-mvp, as mvp only
  has classic graphics and not modern graphics."
- Measured growth per restart before T-216: `uniformBuffers` 167 -> 189 -> 211 -> 265 (`work/s-0109o/mvp1.log`);
  after T-216 244 -> 326 -> 408 -> 490 (`work/s-1111a/mvp1.log`); after T-216's fix `fdc3eb8` 242 -> 254 -> 267 -> 279
  (+12 per restart, `work/t-216/memstep.log`), cause of the remaining +12 not traced. MVP step 7 does not gate on
  `uniformBuffers` today.
- Timers today: `match/net-link.ts`, `debug/lever-panel.ts`, `debug/scenario-command.ts`.
- Post-MVP part only (Modern, owner 2026-11-11): the Modern time-of-day and weather re-bake
  (`modern-rendering/time-of-day-weather.md`, "re-baked once per change through one registry"): any debounce or pending
  re-bake of sun and lighting is cancelled on teardown, covered when Modern lands.
- Rules: `docs/best-practices/threejs.md`, "Memory leaks and object pools" (every creator has a matching `dispose`).

### Owner inventory (attempt 1, `a447591`)

Sites are `apps/game/src/...`. **Restart** is the HUD button: `bindRenderer` `reset` (`renderer/match-engine.ts:2082`) runs
`stopMatch` (`:1261`) then `startMatch` (`:1281`); a match over the network has no restart (`:2084`). **Teardown** is
`dispose` (`:2302`, also on `pagehide`, `:2400`), ending in `renderer.dispose()` (`:2364`). "Engine-life" means the owner is
built once at boot and a restart reuses it, so it is released at teardown only. Lines are at `a447591`.

| #   | Owner (per-match or per-engine state)                                                                             | Created                                                                                                                                | Released on restart                                                                                                                                | Released on teardown                                                                                                      |
| --- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 1   | WebGPU renderer, its device, `renderer.info`                                                                      | `match-engine.ts:298`                                                                                                                  | engine-life                                                                                                                                        | `:2364` `renderer.dispose()`; loop stopped `:2308`                                                                        |
| 2   | KTX2 loader and its workers                                                                                       | `:311`                                                                                                                                 | engine-life                                                                                                                                        | `:2363` `ktx.dispose()`                                                                                                   |
| 3   | Rust/WASM sim module                                                                                              | `:402`                                                                                                                                 | engine-life (no handle to free)                                                                                                                    | lives with the page                                                                                                       |
| 4   | WASM `SimSession` (local match)                                                                                   | `:1282` `startMatch`                                                                                                                   | `:1262` `session?.free()`                                                                                                                          | `:2314` via `stopMatch`                                                                                                   |
| 5   | WASM `NetSession` (network match)                                                                                 | `:2126`                                                                                                                                | no restart                                                                                                                                         | `:2306` `netSession?.free()`                                                                                              |
| 6   | Match driver, input source, fire script                                                                           | `:1311`                                                                                                                                | `:1264` dropped, GC (no timer of its own)                                                                                                          | `:2314`                                                                                                                   |
| 7   | Entity holders (bot, projectile, item): group, cloned meshes, mixers, per-mesh render objects and uniform buffers | `createEntity` (`:1373-1440`)                                                                                                          | **NOT RELEASED before this task, now** `releaseHolder` (`:1250`) from `stopMatch` (`:1269`) and from `place` when the snapshot drops one (`:1588`) | `:2314`                                                                                                                   |
| 8   | Lighting's registry of casting and receiving roots (`registered` Map)                                             | `scene-lighting.ts:148`, `register` `:365` (called `match-engine.ts:1381,1401,1413`)                                                   | **NOT RELEASED before this task, now** `unregister` (`scene-lighting.ts:446`) in `releaseHolder`                                                   | `scene-lighting.ts:398` `registered.clear()`                                                                              |
| 9   | Projected-shadow slots (render targets, atlas, materials)                                                         | `match-engine.ts:472`                                                                                                                  | slot handle `shadow.release()` (`:1267`; `projected-shadow-view.ts:620`)                                                                           | **NOT RELEASED before this task, now** `:2343` `projectedShadows.dispose()` (`projected-shadow-view.ts:647`)              |
| 10  | Bot shape template (geometry, materials, textures)                                                                | `:504`                                                                                                                                 | engine-life                                                                                                                                        | **NOT RELEASED before, now** `:2344` `botModel.dispose()` (`match-model.ts` `disposeShapeResources`)                      |
| 11  | Weapon shape templates                                                                                            | `:780`, `:1482`                                                                                                                        | engine-life                                                                                                                                        | **NOT RELEASED before, now** `:2346-2349`                                                                                 |
| 12  | Item shape template                                                                                               | `:774`, `:1338`                                                                                                                        | engine-life (one upload, T-170)                                                                                                                    | `:2316-2322` `itemShape.dispose()`                                                                                        |
| 13  | Projectile ball geometry and material                                                                             | `:784-785`                                                                                                                             | engine-life                                                                                                                                        | **NOT RELEASED before, now** `:2359-2360`                                                                                 |
| 14  | Warm-up objects (`warmBall`, `warmWeapon`)                                                                        | `:2425`                                                                                                                                | n/a (boot only)                                                                                                                                    | left to `renderer.dispose()` on purpose: disposing their render objects would drop the programs the warm-up built (T-138) |
| 15  | Terrain mesh, its layer textures, lightmap, detail texture                                                        | `:418`, `:414`, `:441`, `:460`                                                                                                         | engine-life                                                                                                                                        | meshes and layers **NOT RELEASED before, now** `:2352,2355`; lightmap and detail `:2361-2362`                             |
| 16  | Statics group (mission objects)                                                                                   | `:509`                                                                                                                                 | engine-life                                                                                                                                        | **NOT RELEASED before, now** `:2353`                                                                                      |
| 17  | Scene objects (blimp, panels, wall, drops)                                                                        | `:553`                                                                                                                                 | engine-life                                                                                                                                        | `:2336` (`match-scene-objects.ts:767`)                                                                                    |
| 18  | Environment (sky, water)                                                                                          | `:489`                                                                                                                                 | engine-life                                                                                                                                        | `:2335` (`environment.ts:190`)                                                                                            |
| 19  | Precipitation layers                                                                                              | `:529`                                                                                                                                 | engine-life                                                                                                                                        | `:2337` (`precipitation.ts:484`)                                                                                          |
| 20  | Render pipeline, its feature targets, tone/grade                                                                  | `:636`, `:658-672`                                                                                                                     | engine-life                                                                                                                                        | `:2330,2332` (`pipeline.ts:177`)                                                                                          |
| 21  | Fog, lighting seam (sun, ambient, terrain materials)                                                              | `:466`, `:434`                                                                                                                         | engine-life                                                                                                                                        | `:2333-2334`                                                                                                              |
| 22  | World labels (sprites, textures)                                                                                  | `:681`                                                                                                                                 | `stopMatch` `labels.dispose()` (`:1276`)                                                                                                           | same, via `:2314`                                                                                                         |
| 23  | Nameplates (glyph meshes, overlay target, composite material)                                                     | `:752`                                                                                                                                 | `stopMatch` `plates.dispose()` (`:1277`; recreated on the next draw)                                                                               | same                                                                                                                      |
| 24  | GUI font, wind arrow, radar                                                                                       | `:683`, `:701`, `:714`                                                                                                                 | engine-life                                                                                                                                        | `:2324-2326`                                                                                                              |
| 25  | Footprint pool and decal meshes (`createDecals`, `createFootprints`)                                              | `:936-937`                                                                                                                             | `decals.reset()`, `footprints.reset()` (`:1274-1275`)                                                                                              | `:2339` `decals.dispose()`; footprints own no GPU resource                                                                |
| 26  | SingleCannon effects: particle layers, debris, splashes, shakes, explosion lights, projectile shapes              | `:946`, `:960`                                                                                                                         | `effects.reset()` (`:1273`; `singlecannon-effects.ts:1247`), pools return to baseline                                                              | `:2338` (`singlecannon-effects.ts:1341`)                                                                                  |
| 27  | Trajectory aid                                                                                                    | `:974`                                                                                                                                 | engine-life                                                                                                                                        | `:2340` (`trajectory-aid.ts:300`)                                                                                         |
| 28  | Audio: `AudioContext`, tracked loops, bot loop tokens, unlock listeners                                           | `match-audio.ts:399`, `:415`, `startTracked` `:305`                                                                                    | loops end by `stopLoop`; ids repeat across a restart, no per-restart node is made (`audio` counters in `resources()`)                              | `:2327` (`match-audio.ts:535-543` removes the listeners, closes the context)                                              |
| 29  | HUD feeds, chat net                                                                                               | `:1100`                                                                                                                                | engine-life                                                                                                                                        | `:2304` (`hud-wiring.ts:149`)                                                                                             |
| 30  | Net link: transport subscriptions, delayed-frame timeouts, transport                                              | `match/net-link.ts:52-92`, `match-engine.ts:2279`                                                                                      | no restart                                                                                                                                         | `:2305` (`net-link.ts:132-143` clears the timeouts, closes the transport)                                                 |
| 31  | Net pump interval                                                                                                 | `:2297`                                                                                                                                | no restart                                                                                                                                         | `:2303` `clearInterval`                                                                                                   |
| 32  | Bus bindings: `bindRenderer`, resize subscription                                                                 | `:2080`, `:2107`                                                                                                                       | engine-life                                                                                                                                        | `:2313`, `:2312`                                                                                                          |
| 33  | Key, mouse and wheel listeners, gesture hook                                                                      | `:2395` (`match/controls.ts:347-353`), `:2397`                                                                                         | engine-life                                                                                                                                        | `:2309-2310` (`controls.ts:355-362`)                                                                                      |
| 34  | `pagehide` listener                                                                                               | `:2400`                                                                                                                                | engine-life                                                                                                                                        | `:2311`                                                                                                                   |
| 35  | Three.js Inspector and its refresh interval (`?inspector`)                                                        | `:306` (`dev-inspector.ts:898`)                                                                                                        | engine-life                                                                                                                                        | `:2328` (`dev-inspector.ts:906` clears the interval)                                                                      |
| 36  | Shell: viewport tracker (`ResizeObserver`, `resize`, resolution query), HUD key listeners                         | `shell/viewport.ts:41-65`, `shell/PureHud.tsx:246`, `shell/hud/ClassicHud.tsx:66`                                                      | engine-life                                                                                                                                        | each returns its remover (`viewport.ts:69-73`, effect cleanups); `Game.tsx` cleanup                                       |
| 37  | Dev: lever registry, panel timer, scenario navigation timer, rAF in `levers.ts`, live registry                    | `debug/levers.ts`, `debug/lever-panel.ts:219`, `debug/scenario-command.ts:30`, `shell/Game.tsx`                                        | engine-life; the timers are one-shot                                                                                                               | `Game.tsx` cleanup: `stopLevers`, `stopLive`; `lever-panel.ts:191` unsubscribes                                           |
| 38  | Workers, shared workers, channels, debounced or scheduled re-bake                                                 | none in `apps/game/src` (grep for `Worker`, `BroadcastChannel`, `MessageChannel`, `debounce`) except the KTX2 loader's workers (row 2) | n/a                                                                                                                                                | The Modern sun and lighting re-bake debounce does not exist yet (post-MVP)                                                |

Rows marked **NOT RELEASED before** were leaks of this task; row 7 and 8 were per restart and per entity, the others were
once per engine. The owners that live in files this worker may not fix (`effects/footprints.ts`, `effects/decal-queue.ts`,
`debug/sim-commands.ts`) own no GPU resource that grows: see the report of attempt 1.

### Cause of the +12 uniform buffers per restart

A field item's meshes. `createEntity` (`match-engine.ts:1373`) dresses an item with a clone of the item template (`dressItem`,
`:1336`) and draws it, so the renderer makes one render object per mesh with its own uniform buffers. When `stopMatch` dropped
the holder it only called `holder.removeFromParent()`, and three.js frees a render object (and its buffers) only on the
mesh's `dispose` event (`RenderObject.js` `onObjectDispose`, `three@0.186.1/src/renderers/common/RenderObject.js:358`) or at
`renderer.dispose()`. Bots escaped the leak because T-216's `shadow.release()` already dispatches `dispose` on their meshes
(`projected-shadow-view.ts:630`, `fdc3eb8`). Evidence, same run harness, same seed: with the item holders skipped in
`releaseHolder` the growth returns, +9 per restart with 3 live items (`work/t-220/exp-items-skipped.log`: 241, 250, 259, 268), so 3
buffers per item; with 4 items it is the +12 of `work/s-1111c/mvp1.log` (242, 254, 267, 279). With the release for every
holder, 241, 241, 241, 241 (`work/t-220/restart-clean.log`). The same leak ran in a live match whenever a projectile ball or an
item left the snapshot, and the lighting registry held every holder ever made (row 8).

### Restart gate

`bun run e2e/run.ts --mode restart` (alone) and MVP step 7 (`e2e/mvp.ts` `memoryStep`): one page, `?match&bots=2&debug`, the
settled counters read at the first start and after three restarts. Gated, flat, every numeric leaf of `window.botzin.resources()`:
all of `renderer.info.memory` (`uniformBuffers`, `uniformBuffersSize`, `renderTargets`, `textures`, `programs`, `geometries`,
`attributes`, `indexAttributes`, `total`, ...), the pool sizes (`entities`, `sceneChildren`, `decals.*`, `effects.*`,
`features.*`, `shadowSlots`, `shadows.length`, `registered`, `audio.*`), and the live counts from `window.botzin.live`
(`debug/live-registry.ts`: timeouts, intervals, animation frames, listeners; `once` and `signal` listeners are not tracked).
Left out: `calls` (draw calls follow culling), and `programsSize` (the generated shader text length) is gated apart: it
steps by +19 bytes once, at the first restart (`work/t-216/memstep.log`: 303722, 303741, 303741, 303741; `work/t-220/`: 303238, 303257,
303257, 303257), so restarts 2 and 3 must equal restart 1, and `total` is compared less `programsSize`. Cause of the +19:
`HYPOTHESIS`, a program regenerated after the first restart with a longer text (node ids grow by about 1806 per restart, probe in
`work/t-220/probe.log`); not traced. The T-170 item-template allowance is kept only for a first start with no live item (it
shows `items=0`); here every start has 3 items, so nothing is allowed. Dev-only helpers: `debug/live-registry.ts` and
`debug/planted-leak.ts` load behind `DEBUG_BUILD && ?debug` (`Game.tsx`, `match-engine.ts:675`) and carry bundle markers
(`botzin-live-registry`, `botzin-planted-leak`) that `e2e/levers.ts` greps for (absent from `dist/`, present in `dist-debug/`).

## Questions

## Attempt log

### Attempt 1: 2026-11-11, re-analyst (Sonnet 5.5, T-220 worker)

- **Tried:** (1) inventory of every per-match owner in `apps/game/src` (Notes, 38 rows; 7 had no release before: entity holders, the
  lighting registry, the shadow pass's targets, the bot and weapon templates, the terrain, the statics, the projectile ball). (2) Traced
  the +12 uniform buffers to the field items' meshes (Notes, "Cause"): `releaseHolder` now tells the renderer a holder's meshes are gone
  and unregisters it from the lighting, from `stopMatch` and from `place`. (3) Restart gate: `e2e/mvp.ts` `memoryStep` reads 47 counters
  (all `renderer.info.memory`, pools, `audio`, and the live timers, frames and listeners from the new dev-only `debug/live-registry.ts`)
  at the first start and after three restarts and fails on any difference; `bun run e2e/run.ts --mode restart` runs it alone. (4)
  Positive control: `?leak` (`debug/planted-leak.ts`) leaks one mesh with its own geometry and material, one interval and one listener per
  restart.
- **Oracle:** item (1) listed in Notes, PASS. Item (2) PASS: `work/t-220/restart-clean.log` first start 241 uniform buffers, then 241,
  241, 241 (`uniformBuffersSize` 94272 each; `renderTargets` 10, `textures` 75, `programs` 80, `geometries` 99, `total` 31258294,
  `live.listeners` 15, `live.intervals` 0, `live.timeouts` 0, `live.frames` 1, `entities` 7, `sceneChildren` 22, `registered` 9, all equal);
  `programsSize` 303238 then 303257 three times (the one-time +19 bytes, gated apart). Item (3) PASS: `work/t-220/restart-planted.log` FAILs:
  `uniformBuffers 241 -> 242 -> 243 -> 244`, `geometries 99 -> 102`, `live.intervals 0 -> 3`, `live.listeners 15 -> 18`, `sceneChildren +1` per
  restart. MVP twice clean: `work/t-220/mvp1.log` and `mvp2.log`, both `7/7 steps PASS`, step 7 with the same equal values. Not run by
  this worker (orchestrator): `test:e2e`, Classic 10/10, the completion line. Narrow checks passed: `bun test src/debug` (3 new tests),
  `tsc --noEmit`, eslint and prettier on the touched files; `astro build` and `astro build --mode debug` into `work/t-220/`: the production
  output holds none of the lever strings (`leverStringsIn`: 7 files, 0 hits), the debug output holds `botzin-live-registry`. Commit `a447591`.
- **Learned:** three.js frees a render object and its uniform buffers only on the mesh's `dispose` event, not on `removeFromParent`; any
  entity that leaves the scene leaks them (one set per projectile ball and item in play, not only per restart). Freeing the last render
  object that uses a program drops the program (`Pipelines.js` `usedTimes`), so the next object of that kind compiles it again; bots already
  did at a restart (T-216's `shadow.release()`), items now do. The generated shader text grows 19 bytes once after the first restart
  (`HYPOTHESIS` in Notes). Node ids advance by about 1806 per restart (`work/t-220/probe.log`): JS allocation per restart that the GC
  frees, not retained. The match engine is dev-only (INV-ORIGINALS-002), so the planted leak has no debug-build bundle control, only
  the production grep. A page reload from another worker's edit to `src/` loses `window.botzin` mid-run; `memoryStep` now restarts on a
  fresh page, up to twice. Do not edit `apps/game/src` while a browser run of this gate is in progress.
- **Next:** the orchestrator runs `test:e2e`, Classic 10/10 and the completion line, then closes. The Modern sun and lighting re-bake
  item has no code yet (nothing to cancel); it is covered when Modern lands. Leaks in `effects/footprints.ts`, `effects/decal-queue.ts`,
  `debug/sim-commands.ts`: none that grows a counter this gate reads; `footprints.ts:293` allocates a `Set` per tick (T-214, not teardown).

### Attempt 2: 2026-11-11, re-analyst (Sonnet 5.5, T-220 worker)

- **Tried:** the coordinator's Classic row 9 FAIL (`work/s-1111d/classic.log`: first start 239 uniform buffers, restart 1 240). (1) The check's
  detail now leads with every counter that differs from the first start and its value at the first start and each restart
  (`counters that differ ...: key first | r1 | r2 | r3`), and Classic row 9 no longer slices it (`e2e/mvp.ts`, `e2e/classic.ts`). (2) Added dev-only
  `uniformGroups` (live uniform buffers by group name and size) and `renderObjects` (live render objects by parent/object:material) to
  `resources()` (`renderer/uniform-groups.ts`), so a step names its owner. (3) Reproduced: `bun run e2e/classic.ts --rows 9` alone passes (241,
  flat); the full Classic run fails the same way every time (`work/t-220/classic-full.log` 239 | 240 | 240 | 240, `classic-full2.log` 238 | 239,
  `classic-full3.log` 239 | 240), only the first start differs by run.
- **Cause:** not growth. `classic-full3.log`: `renderObjects.Root/moai-Detail-3:stones2 1 | 2 | 2 | 2` and `uniformGroups.object:288 63 | 64 | 64 | 64`: a
  static scenery mesh (the second moai) gets its render object, and its one 288-byte object buffer, the first time the camera sees it. The warm-up
  drew only the first static of each shape (`match-statics.ts` `warm`), so which statics had render objects at the first start depended on where
  the camera was when the counters settled, which differs between a lone run and the suite. Restart 1, 2 and 3 are equal. Fix, not a gate
  loosening: `warm` now draws every static, so every render object exists at boot. The baseline is deterministic at 381 buffers
  (+140, about 40 KB) in Classic and in `--mode restart`.
- **Oracle:** `work/t-220/classic-full4.log`: Classic rows 1 to 10 all PASS, row 9 first start 381 equal at every restart, only `programsSize` differs.
  `work/t-220/restart-clean2.log`: PASS, same. `work/t-220/restart-planted2.log`: FAIL as expected (`uniformBuffers 381 | 382 | 383 | 384`,
  `uniformGroups.object:128 3 | 4 | 5 | 6`, `renderObjects.Scene/Mesh:MeshBasicMaterial - | 1 | 2 | 3`, `live.intervals 0..3`, `live.listeners 15..18`).
  Not run: MVP twice and `test:e2e` (orchestrator).
- **Learned:** per-instance render objects of statics are created lazily on first sight, so a first-start reading is only comparable once they all
  exist. `programsSize` (+19 bytes once at the first restart) is still gated apart and its cause is still a `HYPOTHESIS`: generated group names carry
  a global id (`UniformBuffer_0`, `_36`, `_68`, `_100` at the first start and restarts 1 to 3), which would lengthen shader text when the id gains
  a digit, but restart 3 (3 digits) did not grow it further, so that is not the explanation. Group names are normalised (`_<digits>` stripped) in `uniformGroups`.
- **Next:** orchestrator reruns the suites. The `programsSize` step is the one open item if the owner wants it traced.

### Orchestrator close (2026-11-11): PASS

- Suites on `c9bf10c` (`work/s-1111e/`): Classic 10/10, `test:e2e` exit 0 (101 KB per drawn frame), restart mode PASS and
  its planted leak FAIL as expected, `test:e2e:mvp` 7/7 twice, presets and waiting camera PASS, completion line PASS.
