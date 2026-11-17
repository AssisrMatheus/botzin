# T-370: The match as a scene

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** Every suite PASS on one key, each its own job on the real GPU: `test:e2e`, Classic, MVP, levers; the allocation gate shows zero per-frame allocation; after a match restart, pool sizes, GPU memory and listener counts return to their baseline
- **Attempts:** 0/3
- **Depends on:** T-362, T-364, T-366, T-368, T-369
- **Parent:** T-360

## Objective

`createMatchEngine` is replaced by the engine plus `scenes/match/`, which manages itself: driver, camera rig, sim loop, net, audio, effects, levers.

## Done when

- [ ] `scenes/match/` with `scene.ts`, `state.ts`, `driver.ts`, `camera-rig.ts`, `sim/`, `net/`, `data/`, `match.levers.ts`
- [ ] The engine's loop calls the match scene's `frame` only
- [ ] Audio split into the engine context, the kit and the scene
- [ ] `renderer/match-engine.ts` deleted
- [ ] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- From T-362's validation: remove the two `eslint-disable-next-line` lines in `apps/game/src/scenes/registry.ts` and
  `params.ts` when the match is registered; wire the manager's `writeUrl` (`sceneUrl`) and `reportError` in the engine facade.
- Spec: [`scene-management.md`](../../specs/game/engine/scene-management.md), [`file-layout.md`](../../specs/game/engine/file-layout.md), [`audio.md`](../../specs/game/engine/audio.md), [`effects.md`](../../specs/game/engine/effects.md), [`camera-rigs.md`](../../specs/game/engine/camera-rigs.md), [`scene-levers.md`](../../specs/game/engine/scene-levers.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `apps/game/src/scenes/match/`, `apps/game/src/{renderer,match,net,audio,effects}/` (moves out), `apps/game/src/shell/Game.tsx` (composition root).
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

- **Allocation investigation (T-360, 2026-11-17, [`work/t-360/alloc/report.md`](../../../work/t-360/alloc/report.md)):** P1 `weaponModelFor` context per call (`startWeaponLoad`), P3 `frame` (`driver.stats()` object, boxed `delta`), P4 `draw` (`detailHeight`, `clock.seconds * 1000` as doubles), P6 `advanceBlock`/`stepOnce` (`fed.ms` boxing), P7 `engine/loop.ts:70-109` boxes once the match uses it.

- **From T-368 (Validation 1, 2026-11-17):** the kit still imports 19 `renderer/` helpers (`node-materials`, `world-environment`, `map-environment`, `dts-diffuse`, `shape-light`, `terrain-detail`, `interior-ambient`, `webgpu`, `effects/additive-pass`, …) that file-layout.md's zone and moves tables do not place; place them as the match is cut out, and rename `loadMatchStatics`, `loadMatchInteriors` and `createMatchPipeline` to kit names.

- **From T-368 (Validation 2):** the one `render-kit/` allocation-gate line, `SINGLE/LATE createShapeView` at a projectile spawn, clears when the slot pools build each view at `create`; `parseDevFogStart` moves to the scene or `debug/` with the match's cut-out.

## Questions

## Attempt log
