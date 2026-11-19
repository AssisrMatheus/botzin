# T-370: The match as a scene

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** Every suite PASS on one key, each its own job on the real GPU: `test:e2e`, Classic, MVP, levers; the allocation gate shows zero per-frame allocation; after a match restart, pool sizes, GPU memory and listener counts return to their baseline
- **Attempts:** 0/3
- **Depends on:** T-362, T-364, T-368; T-366 only for T-392, T-369 only for T-383 and T-390 (Q16)
- **Children:** T-376 to T-393 (split plan, 2026-11-17); follow-up T-394
- **Parent:** T-360

## Objective

`createMatchEngine` is replaced by the engine plus `scenes/match/`, which manages itself: driver, camera rig, sim loop, net, audio, effects, levers.

## Done when

- [x] `scenes/match/` with `scene.ts`, `state.ts`, `driver.ts`, `camera-rig.ts`, `sim/`, `net/`, `data/`, `match.levers.ts`
- [x] The engine's loop calls the match scene's `frame` only
- [x] Audio split into the engine context, the kit and the scene
- [x] `renderer/match-engine.ts` deleted
- [x] The match plays a released sim from `work/cdn` and checks each sim file against its `release.json` before
      running it (`engine/versions/integrity.ts` `verifySimFile`, T-366; versions.md "Integrity"); the local CDN's sim
      release is republished as a new sim version declaring frame layout 2 (the published `2026.11.17.1` declares 1)
- [x] The dev server serves the working tree's assets index at `/__dev/assets/dev/index.json`, and a `dev` build's boot
      check validates it like a released one (T-366 skips it until then; versions.md "Local now, CDN later")
- [x] The shape templates (and their shared animation data, `render-kit/animation/rig-data.ts`) live in the engine's GPU
      content cache (`engine/assets/gpu-cache.ts`), built once per shape for every scene (animation.md "Shared per-shape
      data"; deferred from T-369)
- [x] The sequence choice (`renderer/bot-animator.ts`: which root, arm and image sequence each thread plays) moves into
      `scenes/match/driver.ts`; the kit keeps the mechanics (animation.md "Drivers decide what plays"; deferred from
      T-369)
- [x] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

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

### Batch boundary B1: 2026-11-18, orchestrator (after T-376 and T-377, on `776c74f`)

- Clean scope-only worktree at `776c74f` (`work/par/worktree.py add b1 --clean`), real GPU, one key
  `776c74f-97ee5c7d1f2375d4`; records in `work/t-360/b1/`.
- **Classic: 10/10 PASS.**
- **test:e2e: 231 checks pass, 2 fail**, both `[dev] allocation` (real clock 166 unaccepted sites, manual clock 3). This
  is the open app-wide gate (T-331, T-327, T-328, T-340; owner Q13), not the moves: the same check on the commit before
  T-376 (`9ec39bc`, `work/t-360/b1/base/`) fails the same way (123 and 2). Site keys compared after undoing the path
  moves: the sites only in the new run sit in code neither child touched and belong to events the real-clock match
  happened to play that time (a debris burst at frames 408 to 440, the player list at frame 347, water steps); under the
  manual clock the two runs differ by one single-sample site (`frameCamera`, 528 B). No moved file gained a site.
- A first run of both suites failed for a setup reason only (the worktree had no `work/` inputs: an unsplit link list);
  it is not a result.

### Batch boundary B2: 2026-11-18, orchestrator (after T-378 and T-379, on `343e833`)

- Clean scope-only worktree at `343e833`, real GPU, one key `343e833-bf95c8bd9381ab61`; records in `work/t-360/b2/`.
- **Classic 10/10. MVP 7/7. Levers PASS. `--mode restart` PASS. `--mode restart --reload` PASS** (the match loaded
  three times through `loadScene`: the counters a scene owns return; GPU memory is recorded until T-390).
- **test:e2e: 232 checks pass, 2 fail**, both `[dev] allocation`: real clock 127 unaccepted sites, manual clock 2, the
  level of the tree before the refactor (123 and 2), with no site under `src/engine/`, `src/pages/` or
  `src/scenes/match/scene.ts`; P7 is gone. The gate is T-400's (owner, 2026-11-18).
- A first take on the uncommitted tree (`work/t-360/b2-first/`) found the one thing B2 was for: the frame loop's
  `deltaS` and `elapsedS` getters were two new allocation sites; fixed in T-379 before it was committed.
- Phase C is prepared, not started (owner): `work/par/phase-c-brief.md` and the rule lists under
  `work/{t380,t389,t391}/oracle/`.

### Phase C, session of 2026-11-18 (orchestrator, workers in scope-only worktrees)

- Done and validated: T-380, T-381, T-382, T-383, T-385, T-388, T-389, T-391 (T-381, T-385 and T-389 closed by the
  owner on the orchestrator's check after a failed second pass). Committed, not validated: T-384 (`ebadefa`), T-386
  (`1cc010b`). Not started: T-387. `renderer/match-engine.ts` is 1,939 lines.
- For B3: the body's real-clock allocation sites sum to about 200 B/frame before and after Phase C and move between
  sibling functions (`work/t-360/alloc/wave3-merged-allocation.out`); the coded causes of P1, P3, P4 and P6 are
  removed, the remaining source is not identified. The owner decides whether that residue is T-400's.
- Detail: [handoff 2026-11-18, session 5](../../handoff/2026-11-18-engine-refactor-6.md).

## Owner answers (2026-11-17, on the split plan `work/t-370-plan/plan.md`)

- **B3 allocation (owner, 2026-11-18, session 8):** the body's remaining real-clock residue at B3 (192.5 B/frame:
  `driver.ts place` 145.0, `match-engine.ts frame` 25.9, `driver.ts stepEntity` 20.7, `createEntity` 0.9; manual
  clock `camera-rig.ts sample` 114.4) is T-400's. T-393's rule 8 checks only that no T-370-owned site grows and the
  scene adds no new site.
- **Q2, released sim:** a dev build may load `?sim=<version>` from the local CDN, ABI-checked and every file hashed
  against `release.json`, the client range skipped in dev only (written into versions.md); the sim is republished
  declaring frame layout 2; world_1 alone is enough for the check.
- **Q13, allocation:** T-370 passes when its own sites (P1, P3, P4, P6, P7) are gone and it adds none; zero across the
  app stays a T-360 DONE criterion, reached through T-331, T-327, T-328 and T-340 (as T-368's clause).
- **Q17, builds:** the match must work in both the dev and the production build (not a dev-only registry entry).
- **Q8, trigger queues:** a follow-up task after the match is a scene; T-370 only splits the effects and audio files.

## Children (filed 2026-11-17 from the split plan, `work/t-370-plan/plan.md`)

Move first, then make the match a scene that still runs the old body, then cut one concern at a time out of that
body, then the cross-scene and release items, then delete. The match plays after every child.

| Phase                           | Children                                                                                                                                                                                              | Batch boundary |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| A, moves                        | T-376 match code into `scenes/match/`; T-377 renderer helpers into the kit and the engine                                                                                                             | B1 after T-377 |
| B, a scene running the old body | T-378 params, `resolve`, `planAssets`, state; T-379 engine facade, the match registered                                                                                                               | B2 after T-379 |
| C, cut concerns out             | T-380 sim loop; T-381 net session and state; T-382 driver; T-383 sequence choice; T-384 pools; T-385 camera rig; T-386 effects split; T-387 audio split; T-388 HUD and overlays; T-389 world and boot | B3 after T-389 |
| D, cross-scene and cut          | T-390 templates in the GPU cache; T-391 levers follow the scene; T-392 released sim checked, dev assets index; T-393 warm-up, debug seam, `match-engine.ts` deleted                                   | B4 = T-393     |

Order: 376 → 377 → 379 and 376 → 378 → 379; 379 → 380 → 381; 380 → 382 → 383 → 390 (383 and 390 also need T-369
closed); 382 → 384 → 386 → 387 (387 also needs 379); 382 → 385; 382 → 388; 379 → 389 → 392 (392 also needs T-366);
379 → 391; everything → 393. T-394 (trigger queues, owner Q8) after T-393.

Risk guards every child keeps (plan section 3): the 250 ms frame clamp stays in the scene and the manual clock path
is unchanged (R1); `Object.keys(window.botzin.match)` and `.net` stay the recorded list until T-393 (R2); from T-380 on
`createMatchFrame(parts)` with a `scene.test.ts` pinning the frame's call order (R3); doubles cross module edges in
`Float64Array` cells (R4); the scene disposes every mesh it made (R5); `writeUrl` copies the `#` fragment byte for byte
(R6); path-keyed records (allocation sites, citations, Covers) follow moves in the same commit (R7); no commit while an
e2e job runs (R12).

## Validation for the children (owner, 2026-11-17)

Every child follows [validation.md "Validator rounds"](../../architecture/validation.md#validator-rounds-owner-2026-11-17):
at most two validator passes, the first fixing the mutation oracle under `work/<child>/oracle/`; children finished in
the same batch (B1-B4) share one validator run; every run keeps its logs, frames, allocation reports and timings so a
FAIL names its cause.

## Orchestrator defaults (2026-11-17) for the plan's questions the owner has not answered

The planner's proposals, adopted so the children can start; the owner may override any of them.

- **Q1:** lever schema `scenes/match/match-params.ts` (scene-levers.md naming; the Done when's `match.levers.ts` reads as
  that file); the match scene's spec is `docs/specs/game/scenes/match.md`, its skeleton written in T-376.
- **Q3:** the dev assets index goes with T-392, whose write list widens to `apps/game/astro.config.mjs` and
  `engine/engine.ts` once T-366 is committed.
- **Q4:** a debug-only capability record (`expose(name, seam)`, `levers`) passed by `Game.tsx` into `createEngine` and
  into the scene context only when `DEBUG_BUILD`; specified in engine-and-scene.md and scene-levers.md in T-379.
- **Q5:** the demo scene stays a separate `Game.tsx` branch until its own task.
- **Q6:** `?match` stays the entry, mapped to `loadScene('match')`; the test knobs are match params in a `debug` field.
- **Q7:** the warm-up stays inside the match until T-393, which wires it through the manager's `warmUp` option.
- **Q9:** the placements in T-377, T-386, T-388 and T-389 are proposals; file-layout.md's moves table gains each file
  in the child that moves it.
- **Q10:** `engine/viewport.ts` takes a render-scale cap the active scene sets on `activate`. Amended by the owner
  (2026-11-18, T-393 Q-A): the match keeps setting it in `create`, before the warm-up, so the warm-up renders at the
  capped size.
- **Q11:** the chat store is injected into the match as a capability (no scene → shell import).
- **Q12:** `ktx` joins `EngineContext`.
- **Q14:** `match/match-driver.ts` becomes `scenes/match/sim/tick-driver.ts`.
- **Q15:** the rollback pump stays a `setInterval` (net I/O, not presentation).
- **Q16:** only T-392 needs T-366; only T-383 and T-390 need T-369 closed.

### Batch boundary B3 (orchestrator, 2026-11-18, session 7)

- Clean scope-only worktree at `66f6d6c` (Phase C complete), real GPU (nvidia/ampere), one key
  `66f6d6c-bf95c8bd9381ab61`; records in `work/orch-1118b/b3-*.out` and `work/runs/66f6d6c-bf95c8bd9381ab61/`.
- **Classic 10/10. MVP 7/7. Levers PASS. `--mode restart` PASS. `--mode restart --reload` PASS** (GPU memory recorded:
  textures 74 | 82 | 90 | 98, geometries 101 | 104 | 107 | 110, as B2's 74 | 83 | 92 | 101 and 101 | ... | 110; T-390
  `48c6a49` makes them flat and gated).
- **test:e2e: 232 checks pass, 2 fail**, both `[dev] allocation` (real clock 122 unaccepted sites, B2 127; manual clock
  1, B2 2).
- Allocation, port sites (`work/orch-1118b/body-sites.py`): the body's real-clock sites were B2 `frameCamera` 82.6,
  `weaponModelFor` 46.8, `draw` 24.1, `stepEntity` 23.2, `frame` 10.3, `sceneView` 10.3, `onTick` 0.9 (198.2 B/frame);
  at B3 the same code sits in `driver.ts place` 145.0, `match-engine.ts frame` 25.9, `driver.ts stepEntity` 20.7,
  `createEntity` 0.9 (192.5). P1 (`weaponModelFor`), P4 (`draw`) and P7 (`engine/loop.ts`) sites are gone; P3's and
  P6's coded causes are removed but `frame` (25.9) and `advanceBlock` + `stepOnce` (23.4, B2 25.1) remain. Manual
  clock: B2 `weaponModelFor` 35.5 + `frame` 26.1 (61.6); B3 `camera-rig.ts sample` 114.4. Audio 84.4 to 25.1 (T-387).
  All port sites 888.2 to 912.6, the growth in `shell/` React HUD code (193.2 to 339.9). Put to the owner.

### Closed (orchestrator, 2026-11-18, session 8)

- Every child done: T-376 to T-393 (T-380 to T-393 validated by batch validators V1 to V6). The match is a scene:
  `scenes/match/scene.ts` composes its modules, `renderer/match-engine.ts` is deleted, the levers bind through
  `match-params.ts` (the `-params.ts` name scene-levers.md records over ADR 0019's `*.levers.ts`).
- The T-370 oracle: B4 on `2c0ff07` (key `2c0ff07-bf95c8bd9381ab61`, real GPU, `work/orch-1118c/b4-*.out`): Classic 10/10, MVP 7/7, levers PASS, `--mode restart --strict` PASS, `--mode restart --reload --strict` PASS, test:e2e 232 ok with only the two `[dev] allocation` checks failing (the residue the owner put on T-400 at B3). Allocation (owner Q13 and the B3 answer): no T-370 site grew and the scene adds none.
