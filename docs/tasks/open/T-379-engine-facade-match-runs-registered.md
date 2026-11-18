# T-379: The engine facade; the match runs as a registered scene

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `engine/engine.test.ts` (inert handle with no adapter: `loadScene` resolves, status `unsupported`; `dispose` order: scene, manager, loop, renderer); `loop.test.ts` unchanged PASS; `scene.test.ts` (resolve → planAssets → create order with a fake body); `bun run e2e/run.ts --only dev:match`, `--only dev:page` (demo untouched), `--mode restart`, allocation oracle (P7 gone; no new site from the facade); a seam-shape check added to the match group: `Object.keys(window.botzin.match)` and `.net` equal the list recorded before the child (R2); a match → match reload through `loadScene` returns listener counts, pool sizes and `sceneChildren` to their values after the first load (engine-and-scene.md "Disposal"; GPU memory recorded, made strict in T-390).
- **Attempts:** 0/3
- **Depends on:** T-377 (engine/webgpu.ts), T-378 (params, resolve).
- **Parent:** T-370

## Objective

`createEngine` owns the renderer, the loop, the viewport and the scene manager; `?match` loads the match through `loadScene`; the match's body still lives in `match-engine.ts` but receives the renderer and is driven by the loop.

## Done when

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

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
