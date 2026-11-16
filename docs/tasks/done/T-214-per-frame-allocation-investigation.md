# T-214: Find and remove per-frame and per-tick allocation (post-MVP)

- **Goal:** G1
- **Agent:** re-analyst
- **When:** post-MVP (owner, 2026-11-11): start after the MVP features land, not before.
- **Oracle:** PASS when all of these hold:
  1. A heap-sampling profile (agent-browser over CDP, `HeapProfiler.startSampling` with `samplingInterval` 512 B,
     on the real GPU: agent-browser headed on the RTX 3070 as `botzin-browser` sets it up, adapter not `swiftshader`,
     run plainly so the hook puts it in `botzin.slice`) of a dev local match, 10 s after the 6 s settle that
     `apps/game/e2e/allocation.ts` uses, taken twice: once on the real clock (ticks and frames) and once on the manual
     clock (frames only). Every allocation site whose stack contains a frame from the port's own code (`apps/*/src`,
     `packages/*/src`, the sim and snapshot glue) is listed in this file with its stack, and is either removed or
     recorded under "Accepted sites" with a reason (for example, allocated once per turn rather than per tick, or
     only on a change). An allocation that three.js r186, React or the browser make on their own is attributed with a
     line cited from the installed source (`apps/game/node_modules/three/src/...`) and does not count against the
     port.
  2. A new automated check, run by `test:e2e`, fails when a sampled allocation in a steady-state match has a stack
     with a port-code frame that is not in this file's "Accepted sites". It replaces `RATE_BOUND_MB_PER_S` as the gate
     in `apps/game/e2e/allocation.ts`; that MB/s figure and the KB-per-frame figure become report-only (printed,
     never failing), citing the owner rule below.
  3. Both profiles and the check's output are under `work/t-214/`. The task-completion line, `test:e2e`, MVP 7/7 and
     `test:classic` pass.
- **Attempts:** 1/3
- **Depends on:** the MVP features (owner). Builds on T-158 (the earlier allocation and stall work, done).

## Objective

Steady-state play allocates nothing per frame or per tick in the port's own code. Total heap use may grow as the app
grows (more features, more content, more state); that growth is not a failure.

## Owner rule (2026-11-11)

"It's ok for allocation to grow as the app grows, it just cannot allocate per frame." A fixed MB/s ceiling on heap
growth is not the gate; allocation that repeats every frame or tick in the port's code is.

## Done when

- [x] Oracle item 1 (as corrected 2026-11-16): both profiles taken, every port-code site listed ("Profiles" and "Port-code sites" below); none accepted, removal is T-314's children
- [x] Oracle item 2: the per-site gate runs in `dev:allocation` (`test:e2e`), names the sites and FAILs on today's tree as expected; the rate and per-frame figures are report-only
- [x] `docs/best-practices/threejs.md` ("Memory leaks and object pools") and `docs/architecture/tooling.md` say how
      the check works and how to add an accepted site
- [ ] Suites pass

## Notes / evidence

- Today's gate (T-158 oracle item 3, `apps/game/e2e/allocation.ts`): `usedJSHeapSize` rises summed every 100 ms.
  Real clock: at most 2.2 MB/s. Manual clock: at most 128 KB per drawn frame.
- Readings of the real-clock rate: 1.4 to 1.7 MB/s after T-158; about 1.8 on 2026-11-09 (`work/s-0109*/e2e.log`);
  2.14 to 2.16 on 2026-11-10 (`work/orch-w*/e2e.log`); 2.18 to 2.22 on 2026-11-11 after T-213, one FAIL
  (`work/t-213/orch-e2e.log`).
- Readings per drawn frame: 89 to 103 KB, which T-158 put down "mostly to three.js's own per-object work"
  (`allocation.ts` header). Under the owner rule that figure must be split into the port's share and three.js's
  share: whatever the port allocates there is in scope.
- Since T-282 the e2e harnesses render on the real GPU, where the per-frame share dominates: 16.7 MB/s over 2409
  frames (`work/runs/a3b3f89-249d178cbb44f29f/e2e-default.log`), 6.27 MB/s over 601 frames
  (`work/runs/442e9f8-761a622d4ea2f490/`). Frame timing (fps, GPU ms) stays with the orchestrator in Claude in Chrome;
  the profiles here run through agent-browser over CDP.
- Places to start (`HYPOTHESIS`, not measured): the per-tick `toMatchHud` object (`apps/game/src/match/match-hud.ts`),
  React re-renders of the Classic HUD when `classicSame` is false, the frame reader's event lists
  (`apps/game/src/match/frame-reader.ts`), nameplates, effects layers, and the WASM-to-JS copies of each tick's frame.

## Profiles (attempt 1, 2026-11-16)

Real GPU (`ADAPTER [real] ... nvidia/ampere`, agent-browser headed, `--mute-audio`), dev server, viewport 960x540,
6 s settle then a 10 s window, `HeapProfiler.startSampling` `samplingInterval` 512 with freed objects included, over
CDP from `apps/game/e2e/allocation.ts`. Run record: `work/runs/c390e5e-890fc321cfacb9d2/t214-allocation.{log,result}`
(`FAIL game e2e`, exit 1: the gate fails, expected). Raw profiles and per-site JSON (with full stacks): `work/t-214/`.

| Clock                   | Frames in window | Heap counter (report-only) | Profile total | Sites with a port frame | Engine-attributed (below) | Profile file                                                   |
| ----------------------- | ---------------- | -------------------------- | ------------- | ----------------------- | ------------------------- | -------------------------------------------------------------- |
| Real (ticks and frames) | 2406             | 16.74 MB/s, 69.6 KB/frame  | 75.0 KB/frame | 317 (73.8 KB/frame)     | 47.0 KB/frame             | `work/t-214/real-clock-2026-11-16T21-15-22.690Z.heapprofile`   |
| Manual (frames only)    | 2191             | 11.79 MB/s, 53.8 KB/frame  | 56.6 KB/frame | 82 (56.5 KB/frame)      | 45.3 KB/frame             | `work/t-214/manual-clock-2026-11-16T21-15-39.958Z.heapprofile` |

The sampler's total (75.0 KB/frame real) agrees with the heap counter (69.6), and the 16.7 MB/s matches T-314's
16.8 to 17 reading. The tick count of the real window is not recorded (no debug handle in this check, by design: its
own bookkeeping would allocate); sites that run per tick show as the same bytes per frame there and 0 on the manual
clock (rows 3 to 5, 7, 10, 11, 14 and 16 below), `HYPOTHESIS` until T-314's children read the tick rate.

## Port-code sites

Every site whose stack holds a port frame. A site is the innermost port frame plus the first frame below it (what the
port called; "itself" when the port function allocated inline). Origin: `port` = allocated in port code, `browser` =
React or a V8 builtin called from port code (the call is the port's; the allocation counts against the port), `three`
= a three.js function called from port code. All KB/frame figures divide the window's sampled bytes by its frames.
Full list with stacks: `work/t-214/real-clock-*.sites.json`, `manual-clock-*.sites.json`. Rows by module: renderer
(`src/renderer`), effects (`src/effects`), HUD and labels (`src/shell`), movie and terrain (WASM glue and sim
readers), codec (frame decoding).

| #   | Module        | Port frame (innermost)                                     | Callee (what allocated)                                  | Real KB/frame | Manual KB/frame | Origin  | Callers (outer to inner)                                                                                                                         |
| --- | ------------- | ---------------------------------------------------------- | -------------------------------------------------------- | ------------- | --------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | game/effects  | `src/effects/singlecannon-effects.ts:841 render`           | `itself`                                                 | 2.04          | 1.28            | port    | update(three_webgpu.js:20373) > frame(match-engine.ts:1540) > draw(match-engine.ts:1430)                                                         |
| 2   | game/renderer | `src/renderer/bot-animator.ts:186 pose`                    | `itself`                                                 | 2.03          | 2.02            | port    | draw(match-engine.ts:1430) > place(match-engine.ts:1165) > sync(bot-animator.ts:151)                                                             |
| 3   | game/effects  | `src/effects/debris.ts:215 advance`                        | `itself`                                                 | 1.38          | 0.00            | port    | update(three_webgpu.js:20373) > frame(match-engine.ts:1540) > advance(singlecannon-effects.ts:700)                                               |
| 4   | game/effects  | `src/effects/explosion-director.ts:232 advance`            | `itself`                                                 | 1.35          | 0.00            | port    | update(three_webgpu.js:20373) > frame(match-engine.ts:1540) > advance(singlecannon-effects.ts:700)                                               |
| 5   | game/effects  | `src/effects/singlecannon-effects.ts:700 advance`          | `itself`                                                 | 1.16          | 0.00            | port    | update(three_webgpu.js:20373) > frame(match-engine.ts:1540)                                                                                      |
| 6   | game/shell    | `src/shell/PureHud.tsx:73 MatchPanel`                      | `vite-deps/react_jsx-dev-runtime.js:192 exports.jsxDEV`  | 1.12          | 0.00            | browser | updateFunctionComponent(client-gQixSBJt.js:5765) > renderWithHooks(client-gQixSBJt.js:4386) > react_stack_bottom_frame(client-gQixSBJt.js:14136) |
| 7   | terrain-view  | `packages/terrain-view/src/terrain-factory.ts:65 update`   | `itself`                                                 | 0.90          | 0.00            | port    | update(three_webgpu.js:20373) > frame(match-engine.ts:1540) > draw(match-engine.ts:1430)                                                         |
| 8   | movie         | `packages/movie/src/movie-wasm.ts:209 pose`                | `(native):0 next`                                        | 0.82          | 0.42            | browser | frame(match-engine.ts:1540) > draw(match-engine.ts:1430) > update(match-scene-objects.ts:243)                                                    |
| 9   | movie         | `packages/movie/src/movie-wasm.ts:209 pose`                | `itself`                                                 | 0.74          | 0.37            | port    | frame(match-engine.ts:1540) > draw(match-engine.ts:1430) > update(match-scene-objects.ts:243)                                                    |
| 10  | game/effects  | `src/effects/particle-layer.ts:141 upload`                 | `itself`                                                 | 0.68          | 0.00            | port    | frame(match-engine.ts:1540) > draw(match-engine.ts:1430) > render(singlecannon-effects.ts:841)                                                   |
| 11  | game/shell    | `src/shell/PureHud.tsx:30 _c`                              | `vite-deps/react_jsx-dev-runtime.js:192 exports.jsxDEV`  | 0.61          | 0.00            | browser | updateFunctionComponent(client-gQixSBJt.js:5765) > renderWithHooks(client-gQixSBJt.js:4386) > react_stack_bottom_frame(client-gQixSBJt.js:14136) |
| 12  | game/renderer | `src/renderer/match-scene-objects.ts:243 update`           | `vite-deps/three.core-BhnHsgRf.js:38446 update`          | 0.55          | 0.00            | three   | update(three_webgpu.js:20373) > frame(match-engine.ts:1540) > draw(match-engine.ts:1430)                                                         |
| 13  | game/renderer | `src/renderer/projected-shadow-view.ts:217 prepareSlot`    | `itself`                                                 | 0.54          | 0.54            | port    | frame(match-engine.ts:1540) > draw(match-engine.ts:1430) > update(projected-shadow-view.ts:294)                                                  |
| 14  | game/renderer | `src/renderer/smoke-trail.ts:32 engineEmission`            | `itself`                                                 | 0.51          | 0.00            | port    | update(match-scene-objects.ts:243) > advanceTo(smoke-trail.ts:96) > frame(smoke-trail.ts:77)                                                     |
| 15  | game/renderer | `src/renderer/match-engine.ts:1165 place`                  | `itself`                                                 | 0.50          | 0.45            | port    | update(three_webgpu.js:20373) > frame(match-engine.ts:1540) > draw(match-engine.ts:1430)                                                         |
| 16  | game/effects  | `src/effects/player-water.ts:136 update`                   | `itself`                                                 | 0.43          | 0.00            | port    | update(three_webgpu.js:20373) > frame(match-engine.ts:1540) > advance(singlecannon-effects.ts:700)                                               |
| 17  | game/shell    | `src/shell/PureHud.tsx:473 DebugPanels`                    | `vite-deps/react_jsx-dev-runtime.js:192 exports.jsxDEV`  | 0.41          | 0.00            | browser | updateFunctionComponent(client-gQixSBJt.js:5765) > renderWithHooks(client-gQixSBJt.js:4386) > react_stack_bottom_frame(client-gQixSBJt.js:14136) |
| 18  | game/renderer | `src/renderer/scene-lighting.ts:147 (anonymous)`           | `itself`                                                 | 0.37          | 0.36            | port    | _renderObjectDirect(three_webgpu.js:44928) > updateForRender(three_webgpu.js:40371) > (anonymous)(three_webgpu.js:3618)                          |
| 19  | game/renderer | `src/renderer/shape-detail.ts:78 show`                     | `itself`                                                 | 0.34          | 0.18            | port    | _projectObject(three_webgpu.js:44638) > _projectObject(three_webgpu.js:44638) > select(shape-detail.ts:85)                                       |
| 20  | game/renderer | `src/renderer/world-fog-shapes.ts:64 (anonymous)`          | `itself`                                                 | 0.08          | 0.33            | port    | _renderObjectDirect(three_webgpu.js:44928) > updateForRender(three_webgpu.js:40371) > (anonymous)(three_webgpu.js:3618)                          |
| 21  | game/renderer | `src/renderer/nameplate.ts:353 update`                     | `itself`                                                 | 0.29          | 0.31            | port    | update(three_webgpu.js:20373) > frame(match-engine.ts:1540) > draw(match-engine.ts:1430)                                                         |
| 22  | game/shell    | `src/shell/Hud.tsx:13 Hud`                                 | `vite-deps/react_jsx-dev-runtime.js:192 exports.jsxDEV`  | 0.30          | 0.00            | browser | updateFunctionComponent(client-gQixSBJt.js:5765) > renderWithHooks(client-gQixSBJt.js:4386) > react_stack_bottom_frame(client-gQixSBJt.js:14136) |
| 23  | game/effects  | `src/effects/singlecannon-effects.ts:841 render`           | `(native):0 next`                                        | 0.26          | 0.29            | browser | update(three_webgpu.js:20373) > frame(match-engine.ts:1540) > draw(match-engine.ts:1430)                                                         |
| 24  | game/renderer | `src/renderer/wind-arrow.ts:19 setBasis`                   | `itself`                                                 | 0.25          | 0.27            | port    | drawWindArrow(match-engine.ts:464) > render(wind-arrow.ts:148) > pose3d(wind-arrow.ts:121)                                                       |
| 25  | game/effects  | `src/effects/splash.ts:169 advance`                        | `itself`                                                 | 0.25          | 0.00            | port    | update(three_webgpu.js:20373) > frame(match-engine.ts:1540) > advance(singlecannon-effects.ts:700)                                               |
| 26  | game/shell    | `src/shell/PureHud.tsx:118 (anonymous)`                    | `vite-deps/react_jsx-dev-runtime.js:192 exports.jsxDEV`  | 0.24          | 0.00            | browser | react_stack_bottom_frame(client-gQixSBJt.js:14136) > MatchPanel(PureHud.tsx:73) > map((native):0)                                                |
| 27  | terrain       | `packages/terrain/src/terrain-wasm.ts:106 copyTo`          | `(native):0 subarray`                                    | 0.23          | 0.00            | browser | frame(match-engine.ts:1540) > draw(match-engine.ts:1430) > update(terrain-factory.ts:65)                                                         |
| 28  | game/renderer | `src/renderer/match-engine.ts:1540 frame`                  | `itself`                                                 | 0.22          | 0.10            | port    | update(three_webgpu.js:20373)                                                                                                                    |
| 29  | game/renderer | `src/renderer/projected-shadow.ts:203 lightBasisInto`      | `itself`                                                 | 0.21          | 0.22            | port    | draw(match-engine.ts:1430) > update(projected-shadow-view.ts:294) > prepareSlot(projected-shadow-view.ts:217)                                    |
| 30  | game/renderer | `src/renderer/projected-shadow-view.ts:294 update`         | `itself`                                                 | 0.21          | 0.20            | port    | update(three_webgpu.js:20373) > frame(match-engine.ts:1540) > draw(match-engine.ts:1430)                                                         |
| 31  | game/renderer | `src/renderer/projected-shadow.ts:139 prepareShadow`       | `itself`                                                 | 0.20          | 0.20            | port    | draw(match-engine.ts:1430) > update(projected-shadow-view.ts:294) > prepareSlot(projected-shadow-view.ts:217)                                    |
| 32  | codec         | `packages/codec/src/msgpack.ts:121 (anonymous)`            | `itself`                                                 | 0.20          | 0.00            | port    | encode(msgpack.ts:187) > wrap(msgpack.ts:110) > map((native):0)                                                                                  |
| 33  | game/shell    | `src/shell/PureHud.tsx:544 PureHud`                        | `vite-deps/react_jsx-dev-runtime.js:192 exports.jsxDEV`  | 0.19          | 0.00            | browser | updateFunctionComponent(client-gQixSBJt.js:5765) > renderWithHooks(client-gQixSBJt.js:4386) > react_stack_bottom_frame(client-gQixSBJt.js:14136) |
| 34  | game/match    | `src/match/interpolation.ts:20 toScene`                    | `itself`                                                 | 0.19          | 0.18            | port    | draw(match-engine.ts:1430) > frameCamera(match-engine.ts:1260) > placeCamera(match-engine.ts:1239)                                               |
| 35  | game/renderer | `src/renderer/match-scene-objects.ts:243 update`           | `itself`                                                 | 0.17          | 0.14            | port    | update(three_webgpu.js:20373) > frame(match-engine.ts:1540) > draw(match-engine.ts:1430)                                                         |
| 36  | game/renderer | `src/renderer/shape-detail.ts:85 select`                   | `vite-deps/three.core-BhnHsgRf.js:9934 getWorldPosition` | 0.16          | 0.00            | three   | _projectObject(three_webgpu.js:44638) > _projectObject(three_webgpu.js:44638) > _projectObject(three_webgpu.js:44638)                            |
| 37  | game/renderer | `src/renderer/match-statics.ts:153 update`                 | `itself`                                                 | 0.16          | 0.03            | port    | update(three_webgpu.js:20373) > frame(match-engine.ts:1540) > draw(match-engine.ts:1430)                                                         |
| 38  | game/renderer | `src/renderer/match-engine.ts:1239 placeCamera`            | `itself`                                                 | 0.16          | 0.16            | port    | frame(match-engine.ts:1540) > draw(match-engine.ts:1430) > frameCamera(match-engine.ts:1260)                                                     |
| 39  | game/effects  | `src/effects/camera-shake.ts:68 update`                    | `itself`                                                 | 0.15          | 0.00            | port    | update(three_webgpu.js:20373) > frame(match-engine.ts:1540) > advance(singlecannon-effects.ts:700)                                               |
| 40  | game/renderer | `src/renderer/movie-pose.ts:5 movieMatrix`                 | `itself`                                                 | 0.15          | 0.11            | port    | frame(match-engine.ts:1540) > draw(match-engine.ts:1430) > update(match-scene-objects.ts:243)                                                    |
| 41  | game/renderer | `src/renderer/projected-shadow.ts:71 globalShadowSettings` | `itself`                                                 | 0.14          | 0.15            | port    | update(projected-shadow-view.ts:294) > prepareSlot(projected-shadow-view.ts:217) > prepareShadow(projected-shadow.ts:139)                        |
| 42  | game/renderer | `src/renderer/sky-state.ts:189 skyBans`                    | `itself`                                                 | 0.13          | 0.14            | port    | follow(environment.ts:248) > follow(sky.ts:265) > setCameraHeight(sky.ts:222)                                                                    |
| 43  | game/renderer | `src/renderer/nameplate-rules.ts:139 plateAnchorScaled`    | `itself`                                                 | 0.12          | 0.14            | port    | frame(match-engine.ts:1540) > draw(match-engine.ts:1430) > update(nameplate.ts:353)                                                              |
| 44  | game/renderer | `src/renderer/wind-arrow-pose.ts:114 poseWindArrow`        | `itself`                                                 | 0.14          | 0.14            | port    | drawWindArrow(match-engine.ts:464) > render(wind-arrow.ts:148) > pose3d(wind-arrow.ts:121)                                                       |
| 45  | game/renderer | `src/renderer/radar.ts:184 render`                         | `itself`                                                 | 0.14          | 0.12            | port    | update(three_webgpu.js:20373) > frame(match-engine.ts:1540) > draw(match-engine.ts:1430)                                                         |
| 46  | game/renderer | `src/renderer/smoke-trail.ts:77 frame`                     | `itself`                                                 | 0.13          | 0.00            | port    | draw(match-engine.ts:1430) > update(match-scene-objects.ts:243) > advanceTo(smoke-trail.ts:96)                                                   |
| 47  | game/renderer | `src/renderer/match-engine.ts:1430 draw`                   | `itself`                                                 | 0.13          | 0.11            | port    | update(three_webgpu.js:20373) > frame(match-engine.ts:1540)                                                                                      |
| 48  | game/renderer | `src/renderer/wind-arrow-pose.ts:72 orientFromDir`         | `itself`                                                 | 0.12          | 0.13            | port    | render(wind-arrow.ts:148) > pose3d(wind-arrow.ts:121) > poseWindArrow(wind-arrow-pose.ts:114)                                                    |
| 49  | game/effects  | `src/effects/water-volume.ts:64 surfaceCrossing`           | `itself`                                                 | 0.13          | 0.00            | port    | advance(singlecannon-effects.ts:700) > update(player-water.ts:136) > updateFroth(player-water.ts:103)                                            |
| 50  | game/shell    | `src/shell/hud/PureClassicHud.tsx:50 PureClassicHud`       | `vite-deps/react_jsx-dev-runtime.js:192 exports.jsxDEV`  | 0.12          | 0.00            | browser | updateFunctionComponent(client-gQixSBJt.js:5765) > renderWithHooks(client-gQixSBJt.js:4386) > react_stack_bottom_frame(client-gQixSBJt.js:14136) |
| 51  | game/renderer | `src/renderer/bot-animator.ts:90 syncBodyThread`           | `itself`                                                 | 0.12          | 0.00            | port    | draw(match-engine.ts:1430) > place(match-engine.ts:1165) > sync(bot-animator.ts:151)                                                             |
| 52  | game/shell    | `src/shell/hud/PlayerList.tsx:49 (anonymous)`              | `vite-deps/react_jsx-dev-runtime.js:192 exports.jsxDEV`  | 0.12          | 0.00            | browser | react_stack_bottom_frame(client-gQixSBJt.js:14136) > PlayerList(PlayerList.tsx:19) > map((native):0)                                             |
| 53  | game/renderer | `src/renderer/sun-flare.ts:39 toScene`                     | `itself`                                                 | 0.12          | 0.11            | port    | draw(match-engine.ts:1430) > update(match-scene-objects.ts:243) > update(sun-flare.ts:175)                                                       |
| 54  | game/renderer | `src/renderer/shape-detail.ts:85 select`                   | `itself`                                                 | 0.03          | 0.12            | port    | _projectObject(three_webgpu.js:44638) > _projectObject(three_webgpu.js:44638) > _projectObject(three_webgpu.js:44638)                            |
| 55  | movie         | `packages/movie/src/movie-wasm.ts:315 records`             | `itself`                                                 | 0.11          | 0.05            | port    | draw(match-engine.ts:1430) > render(singlecannon-effects.ts:841) > upload(particle-layer.ts:141)                                                 |
| 56  | game/renderer | `src/renderer/bot-animator.ts:151 sync`                    | `itself`                                                 | 0.11          | 0.09            | port    | frame(match-engine.ts:1540) > draw(match-engine.ts:1430) > place(match-engine.ts:1165)                                                           |
| 57  | game/renderer | `src/renderer/sky.ts:222 setCameraHeight`                  | `itself`                                                 | 0.11          | 0.10            | port    | draw(match-engine.ts:1430) > follow(environment.ts:248) > follow(sky.ts:265)                                                                     |
| 58  | game/renderer | `src/renderer/wind-arrow.ts:121 pose3d`                    | `itself`                                                 | 0.10          | 0.10            | port    | draw(match-engine.ts:1430) > drawWindArrow(match-engine.ts:464) > render(wind-arrow.ts:148)                                                      |

Below 0.1 KB/frame: 255 more sites, 4.02 KB/frame real, 1.60 manual (all in the sites.json).

real: engine-attributed 47.0 KB/frame, all port-stack sites 73.8, whole profile 75.0, frames 2406, sites 317
manual: engine-attributed 45.3 KB/frame, all port-stack sites 56.5, whole profile 56.6, frames 2191, sites 82

## Engine-attributed allocation (not counted against the port)

The renderer's own per-object work. The first frame below the port is one of three three.js methods, all of which end
in `Renderer._renderScene`: `Renderer.render` (`apps/game/node_modules/three/src/renderers/common/Renderer.js:1496`,
calls `_renderScene` `:1504`; from `radar.ts`, `wind-arrow.ts`, `nameplate.ts` and `projected-shadow-view.ts:194` `renderBitmap`), `RenderPipeline.render`
(`renderers/common/RenderPipeline.js:130`, calls `_quadMesh.render` `:149`; from `pipeline.ts:143`) and `QuadMesh.render`
(`renderers/common/QuadMesh.js:112`, calls `renderer.render` `:118`; from `projected-shadow-view.ts:294` `update`);
`_renderScene` is `Renderer.js:1654`. 47.0 KB/frame real, 45.3 manual, about 80% of the profile. Inside, the leaves
that allocate most are `Node.getCacheKey` (`nodes/core/Node.js:436`, rebuilds `values` per call; `_getChildren` `:370`
calls `Object.getOwnPropertyNames` `:377` and `Object.getPrototypeOf` `:402`, the 4.5 and 3.2 KB/frame native leaves),
`customCacheKey` (`:470`), `RenderObject.getCacheKey` (`renderers/common/RenderObject.js:962`),
`UniformsGroup.updateByType` (`renderers/common/UniformsGroup.js:270`), `Bindings._update`
(`renderers/common/Bindings.js:356`), `DataMap.get` (`renderers/common/DataMap.js:30`), `WebGPUBackend.beginRender`
(`:882`), `_draw` (`:2019`), `Frustum.intersectsObject` (`math/Frustum.js:146`). The gate treats a port call into
`render` whose call tree reaches `_renderScene` (decided per allocation on the call tree, `requiresBelow`, so an entry that allocates itself before its later call is still the engine's), or into `_renderScene`, as the engine's (`ENGINE_ENTRYPOINTS` in `apps/game/e2e/allocation-sites.ts`); a port call
into any other three.js function (rows 12 and 36: `Object3D.update` and `getWorldPosition` in `match-scene-objects.ts`
and `shape-detail.ts`) stays a port site, because `new Vector3` or `clone` called by the port is the port's.
HYPOTHESIS (not checked here): the renderer's share could be cut by fewer or batched render objects and by the
radar, wind arrow and nameplate overlays sharing one pass instead of three more `render` calls (6.5, 6.1 and 5.4
KB/frame each); that is T-314's call.

## Accepted sites

None yet (`ACCEPTED_SITES` in `apps/game/e2e/allocation-sites.ts` is empty; `ENGINE_ENTRYPOINTS` holds the two
three.js entries cited above). A site is accepted only with a cited reason (allocated once per turn, or only on a
change); the sites above are neither removed nor accepted, by the 2026-11-16 correction, until T-314's children.

## The gate

`apps/game/e2e/allocation.ts` (`bun run e2e/run.ts --mode allocation`; pure part and unit test:
`allocation-profile.ts`, `allocation-profile.test.ts`, `bun test e2e/allocation-profile.test.ts` from `apps/game`).
Per clock one check, `allocation: a <clock> match has no unaccepted allocation site with a port-code frame`; the log
prints `ALLOCATION [clock] UNACCEPTED <module> | <frame> => <callee> (leaf <leaf>) | <KB/frame> | <origin>` per site and
the `report-only` line for MB/s and KB/frame. On today's tree: real clock 311 unaccepted sites, manual clock 78
(`work/t-214/run.out`).

## Questions

## Attempt log

### 2026-11-16 orchestrator: oracle brought up to date before attempt 1

Reason: the retired memory locks are gone since 2026-11-12 (AGENTS.md "Jobs"; the hooks use `botzin.slice`), and the
e2e harnesses render on the real GPU since T-282, so the profile runs there through agent-browser over CDP, not on
SwiftShader. The gate's meaning (per site, owner rule) is unchanged. Scope: profile, list and gate. Removing sites
moves to T-314's per-module children, so a listed port-code site may stay neither removed nor accepted here as long
as the gate names it; the new gate is expected to FAIL on today's tree until T-314 closes. Oracle item 1's "removed
or accepted" and item 3's `test:e2e` therefore read: every site listed (and accepted only with a cited reason), the
gate runs and reports per site, and the other suites pass.

### 2026-11-14 orchestrator: measured where it shows

On the real GPU the e2e allocation check fails at about 17 MB/s (T-274's escalation); that measurement is T-314.

### 2026-11-16 attempt 1 (re-analyst): profiles taken, sites listed, gate in place

Did: `allocation.ts` now takes the CDP sampling heap profile per clock and gates per site (`allocation-profile.ts`,
`allocation-sites.ts`, test `allocation-profile.test.ts`, 2 pass); `RATE_BOUND_MB_PER_S` and `FRAME_BOUND_KB` are gone as
gates and print report-only. Ran on the real GPU (`nvidia/ampere`): record
`work/runs/c390e5e-890fc321cfacb9d2/t214-allocation.result` (FAIL by design, 311 and 78 unaccepted sites). Docs:
`threejs.md`, `tooling.md`. Not run: the other suites (task-completion line, `test:e2e` whole, MVP, Classic), and no
site was removed or accepted (scope). Next: T-314's per-module children remove or accept the sites; the run key moves
with every edit, so re-run `--mode allocation` through `run-record` after each.

### Validation (2026-11-16, Opus re-architect) - FAIL

- **Citations.** `apps/game/node_modules/three/src/renderers/common/Renderer.js:1496` is `render( scene, camera )` and
  `:1654` is `_renderScene`; `nodes/core/Node.js:436` `getCacheKey`, `:370` `_getChildren` over
  `Object.getOwnPropertyNames` `:377`: all match. But the `render` key in `ENGINE_ENTRYPOINTS` matches by function
  name only, and in the profiles it covers three different three.js methods (dev bundle
  `node_modules/.vite/deps/three_webgpu.js`): `:43547` `Renderer.render` (from `radar.ts`, `wind-arrow.ts`,
  `nameplate.ts`), `:61112` `RenderPipeline.render` (from `pipeline.ts:143`; source `RenderPipeline.js:130`, calls
  `_quadMesh.render` `:149`) and `:26773` `QuadMesh.render` (from `projected-shadow-view.ts:194 renderBitmap`; source
  `QuadMesh.js:112`, calls `renderer.render` `:118`). Only `Renderer.render` is cited, and the task's "Engine-attributed"
  section says the first frame below the port is `Renderer.render` or `_renderScene`, which is wrong for `pipeline.ts`
  and `renderBitmap`. The attribution is right in substance (both delegate to `Renderer.render`), but oracle item 1
  requires a cited line per engine attribution.
- **Oracle.** Worker record `work/runs/c390e5e-54a1afe7854388e7/t214-allocation.result` (`FAIL game e2e`, exit 1, the
  expected gate FAIL) is no longer valid: the key is now `c390e5e-093831bb96621ff9` (task and docs edits after the run;
  the e2e sources predate it, 16:04:06 vs 21:04:14Z start). Re-ran through `run-record`:
  `work/runs/c390e5e-093831bb96621ff9/t214-allocation.result`, `FAIL game e2e`, exit 1, `ADAPTER [real] ... nvidia/ampere`,
  16.74 MB/s and 69.6 KB/frame report-only, profiles in `work/t-214/validation/`. `bun test e2e/allocation-profile.test.ts`
  2 pass; ESLint clean on the four files; `prettier --check` flags `allocation.ts` and `allocation-profile.ts`.
- **Frames.** None: the oracle compares no frames.
- **Q1 (port frame anywhere).** Sites are keyed on the innermost port frame of each allocating stack, so a port function
  that three.js calls is never hidden by an engine entry: row 18 (`scene-lighting.ts:147` under `_renderObjectDirect`)
  and every row under `Animation` `update` (`three_webgpu.js:20373`, `var Animation`) show it. Only a port frame whose
  next frame is a listed three entry is attributed to the engine. No `@botzin/*` package is pre-bundled into
  `vite-deps` (checked every URL in both profiles). Gap: the name-only `render` key would also accept any other
  three.js `render` the port calls later; and the unit test never exercises `ENGINE_ENTRYPOINTS` nor the "port callback
  under engine render stays a port site" case, the gate's central attribution rule.
- **Q2 (stability).** Two runs on the same code: manual clock 77 sites both runs, 77 common, no drift (smallest site
  23.8 KB over the window, about 46 samples). Real clock 305 vs 309, 295 common; the 24 that differ are each at most
  2.7 KB over 10 s (a few samples; e.g. `player-list.ts:148 inset`, `water-sounds.ts:184 keepOnly`). The window
  (6 s settle, 10 s) is T-158's, cited; there is no floor, which matches the oracle's letter ("a sampled allocation"),
  so nothing is a disguised raised bound. Consequence for T-314: a module whose per-frame sites are removed shows zero
  reliably on the manual clock, but the real-clock tail flickers until those rare sites are fixed or accepted with a
  reason; children should pass 3 in a row on one key. A frequency floor would be an oracle change (orchestrator and
  owner), not a worker's.
- **Q3 (what T-314 needs).** `sites.json` per clock carries `stack` (root first, first stack seen for merged sites),
  `module`, `kbPerFrame`, `origin`, `leaf`; the task table joins both clocks per row. Enough to file children per
  module. Tick rate unrecorded, marked `HYPOTHESIS`.
- **Q4.** Real GPU in both records; MB/s and KB/frame are report-only lines citing the owner rule (header and
  `report-only` comment); `threejs.md` and `tooling.md` say how the check works and how to accept a site; agent-browser
  over CDP (INV-PLATFORM-006), `node:path` joins (INV-PLATFORM-005); nothing under `apps/game/src` or `packages/*`
  changed. `work/t-214/summarise.py` is scratch, fine.
- **Diff.** No invariant or owner-rule breach. Oracle not edited by the worker beyond the orchestrator's correction.
- **Verdict.** FAIL, narrow. To close: (1) give `RenderPipeline.render` (`RenderPipeline.js:130`, `:149`) and
  `QuadMesh.render` (`QuadMesh.js:112`, `:118`) their own cited attribution (entries or reason text) and correct the
  "Engine-attributed" paragraph, or narrow the match so only the cited method is accepted; (2) add unit cases for an
  engine-entry site (attributed, not failing) and a port callback below an engine `render` (still a port site);
  (3) Prettier-format `allocation.ts` and `allocation-profile.ts`; re-run `--mode allocation` through `run-record`
  after the edit. "Suites pass" stays open for the batch closing suites (not run here, by the brief).

### 2026-11-16 attempt 1 (re-analyst), validation gap fixed (no Attempts bump)

The `render` engine entry now requires `_renderScene` below the call (`requiresBelow`, `allocation-sites.ts`) and cites
`Renderer.render`, `RenderPipeline.render` and `QuadMesh.render` with their three r186 lines; the Engine-attributed
paragraph names the right first frames. `allocation-profile.test.ts` has two new cases (engine path accepted, a `render`
without `_renderScene` and a port callback below an engine render stay port sites): 4 pass; ESLint, Prettier and tsc clean.
Final run: `work/runs/c390e5e-890fc321cfacb9d2/t214-allocation.result` (FAIL by design, 311 and 78 unaccepted sites; counts move by a few between runs). Counts and tables above are from it; editing the docs after the run moves the key, the sources do not change.

### Validation (2026-11-16, Opus re-architect, re-check of the attribution gap) - FAIL

- **Citations.** `Renderer.js:1504` calls `_renderScene`; `RenderPipeline.js:130`/`:149` and `QuadMesh.js:112`/`:118`
  say what the reason claims. The callers are swapped: the log shows `projected-shadow-view.ts:194 renderBitmap` calls
  `Renderer.render` (`three_webgpu.js:43547`) and `projected-shadow-view.ts:294 update` calls `QuadMesh.render`
  (`:26773`), not `renderBitmap`.
- **Oracle.** `work/runs/c390e5e-55eb924f79d967b4/t214-allocation.result`, `FAIL game e2e`, exit 1, `ADAPTER [real] ...
nvidia/ampere`. The key moved through docs only: the four `apps/game/e2e/allocation*.ts` files were last written
  16:09:15 to 16:09:47 local, before the run started (21:10:04Z); nothing else under `apps/`, `packages/` or `tooling/`
  is newer than the record apart from generated `.astro`/`.turbo` files. Used without a re-run. `bun test
e2e/allocation-profile.test.ts` 4 pass, ESLint clean, Prettier clean.
- **Frames.** None (no frame oracle).
- **Diff (regression).** `requiresBelow` is checked on `site.stack`, the stack of the first allocating node merged
  into a site. For `pipeline.ts:143 render => three_webgpu.js:61112 render` (`RenderPipeline.render`) that first node
  is `RenderPipeline.render` allocating inline (stored stack ends at `render (three_webgpu.js:61112)`), so the whole
  site, 21.5 KB/frame real and 21.1 manual, including its `Bindings._update` leaves (`:22753`, `var Bindings` at
  `:22555`) under `_renderScene`, is now `UNACCEPTED` (log lines 3 and 316): the main scene's engine work counts
  against the port, it is the biggest failing site, and it depends on the profile tree's walk order, so it can flip
  between runs. The task file still claims 47.1 / 45.2 KB/frame engine-attributed, and its "Port-code sites" table has
  no `pipeline.ts` row, so the list and the gate disagree.
- **Verdict.** FAIL. To close: (1) apply `requiresBelow` per allocating node, not per merged site (for example, put
  "below `_renderScene` or not" into the site key), or give `RenderPipeline.render`'s own inline allocation its cited
  attribution (`RenderPipeline.js:130`); (2) a unit case where the first node under the entry allocates inline and a
  later one goes through `_renderScene`; (3) correct the `QuadMesh.render` and `Renderer.render` callers in the reason
  and the task paragraph; (4) re-run `--mode allocation` through `run-record` and make sure the gate's accepted set
  matches the task's engine-attributed figures and site table.

### 2026-11-16 attempt 1 (re-analyst), second validation gap fixed (no Attempts bump)

Engine-or-port is now decided per allocation on the call tree (the callee's subtree must reach `_renderScene`), before
allocations merge into sites; engine and port allocations of one pair stay separate sites (`Site.engine`), so a site
is port only from its port allocations and walk order no longer matters. `allocation-profile.test.ts`: 6 pass, with
the cases an entry that allocates itself before its later call reaches `_renderScene` (stays engine) and a port
allocation kept apart from the engine's. The task-file callers are swapped (`renderBitmap` calls `Renderer.render`,
`update` :294 calls `QuadMesh.render`). Final record and counts are in `docs/mail/T-214.md`.

### Validation (2026-11-16, Opus re-architect, re-check 3) - FAIL

- **Citations.** Task paragraph ("Engine-attributed allocation") now right: `Renderer.render` from `radar.ts`,
  `wind-arrow.ts`, `nameplate.ts` and `projected-shadow-view.ts:194 renderBitmap`; `QuadMesh.render` from
  `projected-shadow-view.ts:294 update`, matching the log. But the `reason` string in
  `apps/game/e2e/allocation-sites.ts` (unchanged since 16:09:15, printed on every `accepted` line of the log) still reads
  `QuadMesh.render (renderers/common/QuadMesh.js:112, from projected-shadow-view.ts renderBitmap: ...)` and leaves
  `renderBitmap` out of `Renderer.render`'s callers: the gate's own printed citation names the wrong caller.
- **Oracle.** `work/runs/c390e5e-b398795d7ee1116d/t214-allocation.result`, `FAIL game e2e`, exit 1, `ADAPTER [real] ...
nvidia/ampere`, 16.77 MB/s report-only. Sources predate the run (latest `allocation-profile.ts` and `.test.ts`
  16:12:40 local, run 21:12:58Z to 21:13:35Z); nothing under `apps/`, `packages/` or `tooling/` is newer apart from
  generated files. Used without a re-run. `bun test e2e/allocation-profile.test.ts` 6 pass; ESLint and Prettier clean.
- **Frames.** None (no frame oracle).
- **Diff.** The previous gap is closed: `isEngineCall` decides on the call-tree node of the call into the entry
  (`reaches(callee, '_renderScene')`, memoised), so every allocation under one call is judged alike and the walk order
  no longer matters; engine and port allocations of one pair are separate sites (`#engine` key). In the log,
  `pipeline.ts:143 render => three_webgpu.js:61112 render` is `accepted` (21.5 KB/frame real, line 315; 21.1 manual,
  line 401), and the accepted lines sum to 47.2 KB/frame real (task: 47.2) and 45.2 manual (task: 45.1, rounding).
  The unit cases cover inline-first then `_renderScene`, and a `render` with no `_renderScene` below staying a port site.
  No other regression found.
- **Verdict.** FAIL, text only: correct the callers in the `ENGINE_ENTRYPOINTS` `render` reason in
  `allocation-sites.ts` (`renderBitmap` calls `Renderer.render`; `projected-shadow-view.ts` `update` calls
  `QuadMesh.render`), then re-run `--mode allocation` through `run-record` (a source edit moves the key).

### Validation (2026-11-16, Opus re-architect, re-check 4) - PASS

- **Citations.** The `render` reason in `apps/game/e2e/allocation-sites.ts` now names `Renderer.render`
  (`Renderer.js:1496`, `_renderScene` `:1504`) from `radar.ts`, `wind-arrow.ts`, `nameplate.ts` and
  `projected-shadow-view.ts:194 renderBitmap`, and `QuadMesh.render` (`QuadMesh.js:112`, `:118`) from
  `projected-shadow-view.ts:294 update`. That matches the log (`renderBitmap => three_webgpu.js:43547`,
  `update => :26773`) and the task paragraph.
- **Oracle.** `work/runs/c390e5e-890fc321cfacb9d2/t214-allocation.result`, `FAIL game e2e` (the expected gate FAIL,
  311 real / 78 manual unaccepted), exit 1, `ADAPTER [real] ... nvidia/ampere`, run 21:15:02Z to 21:15:40Z. The latest
  source edit (`allocation-sites.ts`, 16:14:55 local) predates it; nothing under `apps/`, `packages/` or `tooling/` is
  newer apart from generated files. The log prints the corrected reason. `pipeline.ts:143` is still engine-attributed
  on both clocks. `bun test e2e/allocation-profile.test.ts` 6 pass; ESLint and Prettier clean.
- **Frames.** None (no frame oracle).
- **Diff.** Text-only change to the reason; no regression.
- **Verdict.** PASS for oracle items 1 and 2 and the docs in "Done when". "Suites pass" stays open for the batch
  closing suites (task-completion line, `test:e2e` with this gate failing by design, MVP, Classic), which this
  validation did not run, by the brief.
