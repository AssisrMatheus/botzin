# T-379: The engine facade; the match runs as a registered scene

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `engine/engine.test.ts` (inert handle with no adapter: `loadScene` resolves, status `unsupported`; `dispose` order: scene, manager, loop, renderer); `loop.test.ts` unchanged PASS; `scene.test.ts` (resolve → planAssets → create order with a fake body); `bun run e2e/run.ts --only dev:match`, `--only dev:page` (demo untouched), `--mode restart`, allocation oracle (P7 gone; no new site from the facade); a seam-shape check added to the match group: `Object.keys(window.botzin.match)` and `.net` equal the list recorded before the child (R2); a match → match reload through `loadScene` returns listener counts, pool sizes and `sceneChildren` to their values after the first load (engine-and-scene.md "Disposal"; GPU memory recorded, made strict in T-390).
- **Attempts:** 2/3
- **Depends on:** T-377 (engine/webgpu.ts), T-378 (params, resolve).
- **Parent:** T-370

## Objective

`createEngine` owns the renderer, the loop, the viewport and the scene manager; `?match` loads the match through `loadScene`; the match's body still lives in `match-engine.ts` but receives the renderer and is driven by the loop.

## Done when

- [x] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [x] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [x] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [x] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370d"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Goal:** `createEngine` owns the renderer, the loop, the viewport and the scene manager; `?match` loads the match
  through `loadScene`; the match's body still lives in `match-engine.ts` but receives the renderer and is driven by the
  loop.
- **Creates / changes:**
  - `engine/engine.ts` `createEngine(canvas, options)`: renderer from `engine/webgpu.ts` (inert handle on no WebGPU),
    the KTX loader (Q12), `createLoop({ schedule: renderer.setAnimationLoop })`, `engine/viewport.ts` (size from the
    shell bus applied once per change, render-scale cap set by the scene: Q10), the scene manager with
    `loadSceneDefinition`, `writeUrl` (`sceneUrl` + `history.replaceState`, reading `location` at call time: R6),
    `reportError` (log + bus), `exclusive` handling, `pagehide` → `dispose`; the dev Inspector attach and uniform
    tracker behind the debug gate; the debug capability record for the seam and levers (Q4). `runBootCheck` stays.
  - `scenes/match/scene.ts`: `exclusive: true`, `create(context, data)` calls `createMatchEngine` refactored to take
    `{ renderer, ktx, … }` from the context and to return `{ frame(info), activate, dispose, seam }` instead of calling
    `setAnimationLoop`, creating or disposing the renderer, or adding `pagehide`. `activate` attaches controls,
    gestures, `bindRenderer` and the viewport subscription (today 2758-2764 and 2426-2458) and publishes
    `renderer/ready`.
  - `frame(info)`: the old `frame(milliseconds)` body with `delta = Math.min(info.deltaS * 1000, MAX_FRAME_MS)` held in
    the existing `last`/`step` cells; `clock.seconds` from `info.elapsedS` in real-clock mode (R1). Manual clock: the
    loop runs with zero delta and the seam's `advance` keeps feeding the fixed loop, as today.
  - `registry.ts`: `match: () => import('./match/scene.ts')` (owner Q17: the match works in both the dev and the production build, so the entry is not dev-gated; R10's bundle grep checks only that no lever registry ships), its eslint-disable removed.
  - `shell/Game.tsx`: `?match` → `createEngine` + `loadScene('match', input)`; the demo path unchanged (Q5);
    `window.botzin` filled from the seam the scene exposes (Q4), same shape (R2).
  - `engine/loop.ts`: **P7** (no boxed `deltaMs / 1000`, no closure numbers on the frame path: cells, as T-340).
- **Stays in `match-engine.ts`:** the whole body (boot fetches, world, entities, camera, sim, net, audio, effects,
  HUD, warm-up, seam), minus renderer creation and disposal, the loop and `pagehide`.
- **Depends on:** T-377 (engine/webgpu.ts), T-378 (params, resolve).
- **Oracle:** `engine/engine.test.ts` (inert handle with no adapter: `loadScene` resolves, status `unsupported`;
  `dispose` order: scene, manager, loop, renderer); `loop.test.ts` unchanged PASS; `scene.test.ts` (resolve →
  planAssets → create order with a fake body); `bun run e2e/run.ts --only dev:match`, `--only dev:page` (demo
  untouched), `--mode restart`, allocation oracle (P7 gone; no new site from the facade); a seam-shape check added to
  the match group: `Object.keys(window.botzin.match)` and `.net` equal the list recorded before the child (R2); a
  match → match reload through `loadScene` returns listener counts, pool sizes and `sceneChildren` to their values
  after the first load (engine-and-scene.md "Disposal"; GPU memory recorded, made strict in T-390).
- **Allocation sites:** P7; the boxed `delta` part of P3.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

**Batch boundary B2: after this child, all four suites on one key, plus `--mode restart` and the allocation oracle.**

- **From T-378 (Validation 1):** `scenes/registry.ts` types its still-empty map `Partial<Record<SceneName, ...>>`;
  registering the match restores `satisfies Record<SceneName, () => Promise<SceneModule>>` and drops the `undefined`
  branch in `loadSceneDefinition` (scene-management.md "The registry").

## Questions

## Attempt log

### Attempt 1: 2026-11-18, main loop (not finished: three oracle items open, not validated, uncommitted)

- **Engine facade** `engine/engine.ts` `createEngine(canvas, options)`: the one renderer (`engine/webgpu.ts`), the KTX2
  loader (moved to `engine/ktx-textures.ts`, Q12), the loop on `renderer.setAnimationLoop`, the scene manager wired to
  the bus (loading, failures) and to the page (version reload, scene URL), `pagehide` disposal, the inert handle
  without WebGPU, the debug capability record (`expose`, `inspector`; Q4). Renderer and KTX2 factories are injected for
  tests.
- **The match is a registered scene:** `scenes/match/scene.ts` `scene` (`exclusive`, `resolve`, `planAssets`, `create`
  over `matchSceneOf(createBody)`); `scenes/registry.ts` has `match` under the full `satisfies Record`.
  `renderer/match-engine.ts` takes `{ bus, canvas, ktx, page, renderer }` and the resolved data, no longer creates or
  disposes the renderer or the KTX2 loader, no longer calls `setAnimationLoop` or listens to `pagehide`, and returns
  `scene: { activate, dispose, frame }` beside its seams. `frame(info)` takes the loop's delta (clamped to 250 ms) and
  elapsed time; `activate` attaches the bus bindings, the viewport subscription, the controls and the gestures and
  publishes `renderer/ready`.
- **P7:** `engine/loop.ts` keeps the frame's numbers in typed-array cells read by the one `FrameInfo`; `loop.test.ts`
  unchanged, 7 pass.
- **Owner rule received mid-task (2026-11-18): only the page reads the URL.** Applied here, since the facade was
  being written against the opposite shape:
  - `pages/_page-params.ts` `readPageParams(location)` is the one read (moved from `scenes/match/url-params.ts`; the
    match's debug switches joined its params: `camera`, `fogStart`, `fullTerrain`, `inspector`, `interiorHazeOnly`,
    `labels`, `leak`, `performance`, `pose`, `preset`, `skyCloudPreview`); `pages/_page.ts` `createPage(window)` is the
    page's capabilities (`replace`, `shareRoom`, `writeScene`, `onHide`, `search`, `hash`), with `sceneUrl` and
    `shareUrl` moved there from `engine/scenes/navigation.ts` and `scenes/match/net/room.ts`.
  - `resolve` takes params only (the URL form of T-378 is gone); the body reads `data.params.debug.*` and calls
    `page.shareRoom`; `net/select-transport.ts` `planTransport` takes `{ joining, relay }` (no page URL form, no
    `location`), the gate's I/O is `gateIoOf(page)` passed to `connect`; the render kit takes `interiorHazeOnly` and
    `previewLayers` as options (`interior-materials.ts`, `environment.ts`, `map-world.ts`) and `parseDevFogStart` left
    the kit; `runBootCheck` receives `baseUri`, `hash`, `search` and `replace`; `debug/planted-leak.ts` takes the leak
    kind. `shell/Game.tsx` calls `readPageParams` once and reads `location` nowhere else (the scenario console command
    is handed `location`: it navigates). `shell/match-input.ts` is deleted.
  - Left: `debug/scenario-command.ts` builds and assigns a URL (a page-level debug tool); `debug/levers.ts` takes the
    query string for the lever registry's `?levers=`.
- **Deferred, with reasons:** `engine/viewport.ts` (Q10) is not created: the match keeps its own viewport
  subscription, attached in `activate` (goes with the camera rig, T-385). The dev Inspector attach and the uniform
  tracker stay in the body (they need the match's objects; T-393). `shell/Game.tsx` keeps the
  `import.meta.env.DEV && url.match !== null` gate around the match page: the registry entry is in every build (Q17),
  but a production page has no assets to load until T-392, and the pinned production-exclusion tests stay as they are.
  The transition's asset scope holds nothing until the dev assets index (T-392). `reportError` logs only (a bus
  failure would blank a running scene).
- **Tests added:** `engine/engine.test.ts` (9: inert handle and `unsupported`, another renderer failure, the hooks'
  order, timestamps, first URL write skipped, a failing scene on the bus, the version reload URL, dispose order and
  idempotence, page hide), `scenes/match/scene.test.ts` (5: hook order over a fake body, exclusive, the scene's own
  resolve with the transport capability, a failing body, seams exposed only in a debug session),
  `pages/_page.test.ts` (8), `pages/_page-params.test.ts` (rewritten for the page reader).
- **Tests changed (named):** `resolve.test.ts` (params only; the debug fields; the URL form is refused),
  `net/select-transport.test.ts`, `select-transport-versions.test.ts` and `room.test.ts` (the plan takes values; the
  share URL test moved to `pages/_page.test.ts`); `render-kit/stack/world-fog.test.ts` (the fog-start parser's test
  moved to the page reader's); `renderer/dev-camera.test.ts`, `debug/dev-inspector.test.ts`,
  `sim/scripted-aim.test.ts` (source patterns: `url.match !== null`, `debugParams.*`, the match loaded with
  `engine.loadScene`).
- **Oracle anchors that moved:** T-378's `work/t378/oracle/` (the URL-form mutants of `resolve.ts`, all of
  `url-params.ts` now in `pages/_page-params.ts`, `shell/match-input.ts` deleted) and T-367's `work/t367/oracle/`
  (`select-transport.ts`). The validator of this task re-anchors or retires them by id.
- **Checks so far** (main tree, real GPU, `work/orch-1118/t379c-*.out`): `tsc` and ESLint clean; `bun test src` 1522+
  pass (one known failure: `loaded-world.test.ts` needs `agent-browser` on PATH); `e2e/run.ts --only dev:match` PASS,
  `--only dev:page` PASS, `--mode restart --strict` PASS; MVP, `bots`, `scenario` and `e2e/net-versions.ts` were
  running when this was written (results in the handoff).
- **Open oracle items:** the seam-shape check in the match group (`Object.keys(window.botzin.match)` and `.net`
  against a recorded list; the seam literals are untouched by this diff); the match-to-match reload through
  `loadScene` returning listener counts, pool sizes and `sceneChildren` to their first-load values; the allocation
  oracle (P7 gone, no new site from the facade).
- **Open oracle items done** (same attempt, main loop):
  - Seam shape: `e2e/match-seam.ts` records the keys of `window.botzin.match` (38) and `.net` (6) as they were before
    the child (the seam literals are untouched by the diff), and the match group's first check compares them
    (`e2e/match.ts`). `--only dev:match` PASS.
  - Scene reload: the debug handle gains `reloadScene()` (`shell/Game.tsx`; the handle follows the seams a reloaded
    scene exposes), and `e2e/run.ts --mode restart --reload` (`e2e/mvp.ts` `memoryStep` option) loads the match three
    times through `loadScene` and gates the counters a scene owns (`live.*`, `entities`, `sceneChildren`, `items`,
    `registered`, `shadowSlots`, `audio.*`, `decals.*`, `effects.*`, `shadows.*`, `worldEmitters.*`); the renderer's
    GPU memory counters are printed, not gated, until T-390. PASS.
  - Allocation: batch boundary B2's first run showed two new sites, `engine/loop.ts get deltaS` and
    `get elapsedS` (a property read boxed a double). Fixed: `FrameInfo` carries its cells (`time`,
    `FRAME_DELTA_S`, `FRAME_ELAPSED_S`) and the match's `frame` reads them. Rerun on the final files
    (`work/orch-1118/t379e-allocation.out`): no site under `engine/`, `scenes/match/scene.ts` or `pages/`; manual
    clock 4 sites and 2 unaccepted (5 and 3 at B1, 2 unaccepted before the refactor), real clock 123 unaccepted (166
    at B1, 123 before the refactor). The gate itself still fails on the app-wide sites (T-400).
- **Records on the final files** (main tree, real GPU): `work/orch-1118/t379e-{allocation,dev-match,dev-page,reload}.out`,
  `t379d-restart.out` (PASS); before the loop fix, unchanged since for what they read:
  `t379c-{mvp,bots,scenario,net-versions}.out` (PASS).
- **B2, first take** (worktree with this diff before the loop fix, key `cc06a54-5635b85008186209`,
  `work/orch-1118/b2-*.out`): Classic 10/10, MVP 7/7, levers PASS, test:e2e 232 pass and the two `[dev] allocation`
  checks failing. The boundary is taken again on the committed tree.

### Validation 1: 2026-11-18, re-architect (black box) - FAIL

- **Citations.** `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3548 citations in 765 files, 69
Covers entries, 0 broken`. `refs`: `engine.ts`, `ktx-textures.ts` covered by engine-and-scene.md; `pages/_page.ts`,
  `_page-params.ts` by shell.md; `scene.ts` by match.md (`scenes/match/`). New tests cite their specs.
- **Oracle.** Records on the final code (key `cc06a54-a1033dc02bd17a6d`; the tree key moved since only by the task file,
  10:16): `t379e-dev-match` PASS (seam shape: 38 match keys, 6 net keys), `t379e-dev-page` PASS, `t379e-reload` PASS
  (pools, `sceneChildren`, `live.*` equal; GPU recorded), `t379e-allocation` FAIL on the open app-wide gate only: the
  P7 loop getter sites of `t379d` are gone, no site in `engine/`, `pages/` or `scene.ts`, and the manual-clock sites
  (`weaponModelFor`, `frame`) are in the T-369 record at their old lines (1167, 1615). `--mode restart` exists only on
  pre-fix code (`t379d-restart`, key 95ce93a5, PASS); my worktree rerun on the final code and the T-367 rerun were
  stopped by Claude Code under host memory pressure (no result). Real GPU on every record. Production build of the
  final tree (worktree, `astro build`): no `createMatchEngine`, `MatchStartError`, `installLevers`, `attachInspector`,
  live registry, scenario or `reloadScene` string; the first chunk now carries `readPageParams` with every debug switch
  name (`leak`, `interiorhazeonly`, `fogstart`, `levers`' `skyClouds.preview` parse), dead in production.
- **Mutation oracle** `work/t379/oracle/` (fixed now): `run-1/` 98 mutants, 86 killed, E20 and C07 equivalent, **10
  survivors**: E21 (`setFrame` never drives the scene), E22 (`debug` not handed to scenes), E25 (`fetchText` replaced),
  C06 (scene `resolve` without the transport plan: the test only checks "an Error"), Q01, Q02 (`registry.ts` has no
  test), T01 T02 T03 T05 (`gateIoOf` has no test). `mutants-browser.json` M01-M12 (match-engine frame, activate,
  dispose, gates): 12/12 survive unit tests, as expected; README says which browser checks pin which.
  Re-anchored: T-378 (R03 R05 R06 R23 I01 I02 T01 T02; R24 retired, the URL form is gone; check adds `src/pages`):
  `run-3/` 83/83 killed, PASS. T-367: T37 re-anchored to `resolve.ts` `joining: room.kind === 'join'`; rerun pending.
- **Frames.** None compared by this task's oracle.
- **Diff.** Gate equivalence with HEAD checked by reading for every `debugParams.*` use: `performance`
  (`DEV && has('debug')`), `inspector`, `labels`, `camera`, `pose`, `fogStart` (`parseFogStart` = old
  `parseDevFogStart`), `fullTerrain`, `preset`, `leak` (`DEBUG_BUILD && get !== null` = `has`; `kind === 'alloc'`),
  `interiorHazeOnly` (`DEBUG_BUILD`, no `?debug`, as before), `skyCloudPreview` (ungated, as before), `?levers=` and
  `?inspector` to `installLevers`: all equal. `frame(info)`: delta and clamp equal; the animation clock is the loop's
  elapsed time (HEAD: the rAF timestamp; a constant offset, look only); the match's first frame now gets one loop
  frame's delta instead of 0 (the loop starts in `createEngine`, before `activate`), so the comment at
  `match-engine.ts:2283` is wrong. `activate`/`dispose` are symmetric and safe without `activate`. Outside `pages/`
  only `Game.tsx` (the island) reads `location`; `debug/scenario-command.ts:31,37` (named in shell.md) and
  `debug/levers.ts` (`applyUrl(search)`, not named) parse what the page hands them: acceptable under the rule.
- **Verdict.** FAIL. The next attempt closes:
  1. The 10 survivors above (engine.test: run the fake animation-loop callback and see the scene's `frame`; assert
     `context.debug` and `fetchText`'s HTTP-error rejection; scene.test: a secure relay plans a transport; a
     `registry.test.ts`; a `gateIoOf` test: `hash`, `search`, `replace`, `clientBase` reach the gate).
  2. `match-engine.ts:324` `trackUniformGroups(renderer.info)` patches the engine's renderer and is never undone (not
     in `dispose` at 2612 nor `fail` at 341): every reload stacks a wrapper and keeps an old `live` Set of every
     binding (engine-and-scene.md "Disposal": a scene resource registered with the engine). Give it an undo and call it.
  3. `fail` (`match-engine.ts:341`) no longer frees the GPU work of a failed boot: at HEAD `renderer.dispose()` did;
     now `botModel` (511), `replicas`, `precipitation`, `sceneObjects`, the foliage texture and later resources stay on
     the engine's device when a later step fails. Release everything built so far.
  4. `prettier --check apps/game/src/renderer/match-engine.ts` fails (the `activate` block, ~2786-2815).
  5. Small: `engine.ts:145` names `shell/page.ts` (it is `pages/_page.ts`); `match-engine.ts:2283` comment (above);
     shell.md "The page URL" should name `debug/levers.ts`; the Game.tsx DEV gate (Q17) is not tracked by T-392 or any
     task; add it. `FrameInfo.time` hands scenes a writable array: say in the spec that it is read only.
     For T-390's notes (recorded, not gated here): each reload grows `textures` +9, `geometries` +3, `uniformBuffers` +5
     and `renderObjects` of the dirigible, the foliage and the checkpoint +1, so those objects are not released by the
     match's `dispose`; the `SCENE_OWNED` comment in `e2e/match.ts` ("rebuilt by a new scene") overstates it.

### Attempt 2: 2026-11-18, main loop (Validation 1's gaps)

- **Uniform tracker undone (defect):** `debug/uniform-groups.ts` `trackUniformGroups` returns `dispose`, which gives
  the renderer's `info` its own methods back and forgets the buffers; the match's `dispose` and `fail` call it. Test:
  a second tracker on the same `info` does not stack on the first (`uniform-groups.test.ts`).
- **A failed boot releases what it built (defect):** the body keeps a `built` list beside `owned`; the bot model, the
  replicas, the precipitation, the scene objects, the foliage texture and, before the first start, the projectile
  geometry and material, decals, world emitters, effects, trajectory aid, HUD wiring, audio and lightning each add
  their release, and `fail` runs them last built first. No unit test can see it (it needs a device); the validator
  judges it by reading.
- **Survivors:** E21 (the loop's frame reaches the active scene, and not before or after it is active), E22 (the debug
  record reaches a scene, or none), E25 (a scene's `fetchText` is the engine's: the signal it passes, a failed response
  rejects), C06 (the scene's transport capability is the page's plan, by `InvalidRelayUrlError`), Q01 and Q02 (new
  `scenes/registry.test.ts`), T01, T02, T03, T05 (`gateIoOf`, in `net/select-transport.test.ts`).
- **Small fixes:** Prettier on `match-engine.ts` and two files the move scripts left unformatted; the comment on
  `EngineOptions.page`; the comment on the match's first frame (it gets one frame's delta now, 0 before); `shell.md`
  names `debug/levers.ts`; T-392 gains the removal of the `DEV` gate around the match page (Q17); T-390 gains the GPU
  resources a reload leaves (9 textures, 3 geometries per reload).
- **Checks:** `tsc`, ESLint and `prettier --check` clean over `apps/game`; unit tests of the touched files pass; the
  browser set reruns on these files (`work/orch-1118/t379f-*.out`).

### Validation 2 (closing): 2026-11-18, re-architect (black box)

- **Citations.** `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3551 citations in 768 files, 69
Covers entries, 0 broken`. The new tests cite their specs (`registry.test.ts` scene-management.md#the-registry,
  `uniform-groups.test.ts` engine-and-scene.md#disposal, `gateIoOf` versions.md).
- **Oracle.** `mutate check-list`: T-379 98/0 problems, browser list 12/0, T-378 83/0, T-367 TS 42/0 (no re-anchor
  needed). `work/t379/oracle/run-2/` (2 shards, command.txt otherwise as written): 96 killed, survivors E20 and C07,
  both on `equivalent.md`: `PASS mutate: every survivor is on the equivalent list`. The ten survivors of run-1 are
  killed by meaningful tests (E21 the loop's frame reaches only the active scene; E22 `context.debug`; E25 the signal
  and the HTTP 404 rejection; C06 `InvalidRelayUrlError` by class; Q01/Q02 `registry.test.ts`; T01-T05 `gateIoOf`).
  T-367 TS list rerun `work/t367/oracle/run-ts-4/`: 41 killed, T15 equivalent, PASS (T37 killed). command.txt's `$P`
  passes several paths to one `--paths`, which the runner refuses: the rerun used one `--paths` per path plus
  `apps/game/src/pages` (script `work/t379/validate2/run-t367.sh`). T-378 `run-3` stands: its eight target files match
  `run-3/orig.sha256`; `select-transport.test.ts` changed after it, so the mutants its tests kill were rerun
  (`work/t379/validate2/t378-recheck/`: T01 T02 R28-R31 killed).
- **Browser records** (key `cc06a54-692a964deee32691`, equal to the tree's before this entry; real GPU, nvidia/ampere):
  `t379f-dev-match` PASS (38 match keys, 6 net keys), `t379f-dev-page` PASS, `t379f-restart` PASS (no counter differs),
  `t379f-reload` PASS (`uniformGroups.render:144` 2 | 1 | 1 | 1: the tracker no longer stacks; textures +9, geometries
  +3 per reload stay T-390's), `t379f-scenario` PASS. `t379f-mvp` was still running and `t379f-allocation` had not
  started when this entry was written.
- **Frames.** None compared by this task's oracle.
- **Diff.** (b) `trackUniformGroups` returns `dispose` (own methods back, `live` cleared); the match calls it in
  `dispose` (match-engine.ts:2726) and `fail` (351); the test pins one wrapper after a second tracker. (c) `fail`
  (345) runs `built` last first plus `owned`, `uniformTracker`, `inspector`. Against the successful `dispose`: every
  `return fail` before 683 has its resources in `built`/`owned`; the projectile, decals, emitters, effects, aid, HUD,
  audio and lightning join `built` at 1534 before the only later `fail` (1565). Not released on that path: what
  `stopMatch` frees in `dispose` (the session when `startMatch` failed after `session = created` at 1485, the
  nameplates' atlas, materials and overlay target, the world labels), and in a debug build a tone-grade module that
  arrives after `fail` (`toneGradeClosed` is not set). None of them is on the device: nothing renders or compiles
  between 290 and 1566, the session lives in this boot's own WASM instance; the foliage mesh is released by neither
  path (T-390). No device resource is left by a failing step. (d) `prettier --check apps/game/src apps/game/e2e`
  clean. (e) `EngineOptions.page` names `pages/_page.ts`; the first-frame comment (2340) is right; shell.md:47 names
  `debug/levers.ts`; T-392 holds the Q17 DEV gate; T-390 holds the per-reload growth.
- **Verdict.** PASS on the oracle, the reading and the five browser records above, conditional on `t379f-mvp` PASS and
  `t379f-allocation` failing only outside `src/engine/`, `src/pages/` and `src/scenes/match/scene.ts`; the
  orchestrator checks those two records before closing.

### Orchestrator check: 2026-11-18 (the two records Validation 2 left open)

- `work/orch-1118/t379f-mvp.out`: MVP 7/7 PASS. `t379f-allocation.out`: the gate fails only on app-wide sites (real
  clock 128 unaccepted, manual clock 2, T-400); no site under `src/engine/`, `src/pages/` or
  `src/scenes/match/scene.ts`. Both on the final files, real GPU.
- Left for T-380 (its rule 1, "a failing start leaves nothing running"): when the first `startMatch` fails, `fail`
  does not free the sim session, the nameplates and the world labels (`renderer/match-engine.ts`, the
  `return fail(started)` path); nothing of them is on the GPU.
