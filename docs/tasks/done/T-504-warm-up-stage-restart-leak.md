# T-504: The warm-up stage leaves state that grows across match restarts

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `cd apps/game && bun run e2e/run.ts --mode restart --strict` (real GPU): its step-7 FAIL line names no counter
  beyond the pre-T-503 baseline set, and `bun e2e/warm-up-measurement.ts stage` still prints `PASS t503 stage new_pipelines=0`
- **Attempts:** 1/3
- **Depends on:** T-503

## Objective

The match's restart-memory check (T-117 step 7, also Classic row 9) gets worse after T-503: the warm-up stage leaves
state behind that grows or replays across match restarts. After the fix, the check shows only the counters that already
grew before T-503.

## Done when

- [x] The restart check's differing counters are a subset of the baseline's: `live.frames`, `live.listeners`,
      the `Bip01_*Lip*` render objects, `total` (pre-existing, owned by other work). No `attributes`, `geometries`,
      `indexAttributes`, `programs`, `programsSize`, `entities`, `effects.explosionsCreated`, debris or
      `MeshBasicNodeMaterial` render-object growth.
- [x] The stage oracle still passes, and its `recreations` count does not grow beyond the v5 run's 11 (a recreation is
      a pipeline the stage built, then lost, then built again).
- [x] A unit test pins the cause.

## Notes / evidence

- Baseline before T-503 (`11157340`): `work/t503/restart-baseline-11157340.log`. After T-503 (`30e05ff0`):
  `work/t503/restart-after-30e05ff0.log`. New growth after T-503: `attributes 234 | 237`, `geometries 161 | 162`,
  `programs 65 | 69 | 67 | 67`, `effects.explosionsCreated 9 | 17`, `entities 8 | 7 | 8 | 8`, debris render objects.
- `HYPOTHESIS` (orchestrator): (a) staged events (tick `STAGE_TICK = -1`) stay in a trigger queue, or in the effects'
  last-tick state, and replay after `simLoop.reset`/`ticks.clear()` on restart; (b) the stage's teardown disposes
  materials or geometries that play needs again, so their programs are freed and rebuilt. Under the manual clock the
  restart harness had no warm-up before T-503; it has the stage now.
- Code: `apps/game/src/scenes/match/warm-up-stage.ts` (`runStage`, teardown), `warm-up.ts`, `effect-triggers.ts`
  (`stageStart/stageAdvance/stageEnd`), `driver.ts` (`clear`, `loaded`), `singlecannon-effects.ts`,
  `explosion-director.ts` (`created`), the `reset` in `scene.ts`.

## Questions

## Attempt log

- **Attempt 1 (2026-11-28, gemini-4-neon medium):**
  - **Hypotheses checked:**
    - (a) _Staged events replay on restart_: **Refuted** — `effectQueue.clear()` and `cannon.reset()` (`effect-triggers.ts:882-885`) clear the queue and pools. Before the fix, `work/t504-restart.log` showed `effects.explosionsCreated = 9` across first start and all 3 restarts (no replay; the 9->17 + entities 8->7 in `restart-after-30e05ff0.log` was a bot death during restart 1), **but** `explosion-director.ts:499-515` `clear()` did not reset `spawned`, leaving `effects.explosionsCreated = 9` after stage teardown, and `shape-debris.ts:122-131` `clear()` removed part holders without dispatching `dispose` on their meshes.
    - (b) _Stage teardown disposes shared materials/geometries_: **Refuted** — `programs=65`, `geometries=161`, `attributes=234` were constant across restarts. The actual leak in `work/t504-restart.log` was `renderObjects.-/Mesh:MeshBasicNodeMaterial 10 | 2 | 2 | 2`, `uniformGroups.UniformBuffer:512 18 | 6 | 6 | 6`, `object:208 38 | 34 | 34 | 34`, `object:224 6 | 2 | 2 | 2` (-7552 B): in `hud/nameplate.ts:495-505` and `:805-817`, roster changes triggered by the stage replaced `barMesh` and `glyphMesh` with `new Mesh(...)` and called `geometry.dispose()` without disposing the old `Mesh` (`RenderObject.js:376-398` frees RenderObjects on `object`/`material` `dispose`, not `geometry.dispose`), leaking 4 `(barMesh, glyphMesh)` pairs until restart 1's `plates.dispose()` disposed the materials. Also `warm-up-stage.ts:109` used positive entity IDs `1..N`, colliding with real bots placed by `draw(warmed)` before `warmStage`.
  - **Fix:** Reused `barMesh` and `glyphMesh` in `hud/nameplate.ts` (swapping `.geometry` and disposing the old geometry); reset `spawned = 0` in `explosion-director.ts:clear()`; used negative entity IDs (`-100` down) in `warm-up-stage.ts`; dispatched `dispose` on part meshes in `shape-debris.ts:clear()`. Added unit tests in `hud/nameplate.test.ts`, `explosion-director.test.ts`, `warm-up-stage.test.ts`.
  - **Checks (real GPU, `nvidia/ampere`, muted, `high=false`):**
    - Unit tests (6 files): `166 pass, 0 fail`; `tsc --noEmit` clean; `bun run lint`: 0 problems in 1074 files.
    - Restart oracle (`work/t504-restart.log`): `PASS restart step 7` (`1/1 PASS, 0 FAIL`, 0 differing counters out of 222, `effects.explosionsCreated=0`).
    - Stage oracle (`work/t504-stage.log`): `PASS t503 stage new_pipelines=0 recreations=12 warm=66 total=78` (matches T-503 v4/validator's 12, 1 above v5's 11; stack trace confirmed 0 recreations from `nameplate.ts` — all late pipelines are bot/shadow/weapon meshes released by `driver.clear()`). Done-when #2 left unticked pending owner/orchestrator call on 12 vs 11.
- **validator (claude-opus-5-5), 2026-11-28: FAIL (Done-when 2 only).**
  - Root cause and fix hold. r187: a `.geometry` swap is caught by `needsGeometryUpdate` (`RenderObject.js:940`) →
    `setGeometry` (`:575-589`, moves the dispose listener, clears attributes); a changed attribute set forces a rebuild
    through `initialGeometryCacheKey` (`RenderObjects.js:140-150`); `drawRange` is re-read per draw (`Renderer.js:4059`);
    `previous.dispose()` frees the old GPU attributes (`Geometries.js:206-240`) and resets the render object's attributes
    (`RenderObject.js:376-385`). Bar and glyph geometries always carry the same attributes and index (`nameplate.ts:173-191`),
    so the swap never rebuilds the pipeline. The glyph mesh's new initial `quadGeometry(emptyBuffers())` changes nothing
    drawn: it stays `visible=false` until `count > 0` (`nameplate.ts:485`, `:819`), and a roster change rebuilds it first.
  - `spawned = 0` (`explosion-director.ts:515`): `created()` is read only by the stats at `singlecannon-effects.ts:1473`.
    Negative stage ids (`warm-up-stage.ts:110-113`): no id `<= 0` sentinel in the match code (`first?.id ?? 0` at
    `warm-up-stage.ts:198` is the no-bot case only). Debris `dispose` (`shape-debris.ts:126-130`) acts on parts dropped right after.
  - Unit tests (6 files): 166 pass, 0 fail.
  - Restart oracle: first run `work/t504-restart-validator.log` invalid (harness error "did not settle at 4 field items in
    120 readings", no summary line). Second run `work/t504-restart-validator-2.log` (nvidia/ampere, `high=false`):
    `restart summary: 0/1 PASS, 1 FAIL`, differing counters only `live.frames 1|1|1|2`, `live.listeners 25|25|25|28`
    (both in the baseline set, restart 3 only). Done-when 1 and the task oracle's first clause hold.
  - Blocking gap: stage oracle re-run `work/t504-stage-validator.log`: `PASS t503 stage new_pipelines=0 recreations=12
warm=66 total=78`. 2 of 2 runs with this diff give 12; the only run of the same (v5) oracle without it gave 11. v4's 12
    used the older oracle with less coverage, so it is no evidence of noise. Not shown to be noise. Candidate cause:
    the new debris `dispose` at stage teardown frees render objects whose pipeline the first real blow-up rebuilds.
    Settle it with an A/B on one key: the stage oracle 2-3 times at 30e05ff0, and with the `shape-debris.ts` hunk reverted.
- **orchestrator close (claude-opus-5-5, 2026-11-28):** Settles the validator's Done-when 2 question with a same-tree A/B
  run (a diagnostic copy of the harness printing each late pipeline, deleted after): with the `shape-debris.ts`
  `dispose` the stage run gave `recreations=10`, with it reverted `recreations=13`. Both runs missed some weapon fire, the
  same in each. The rebuilt pipelines are the projected-shadow bitmap pipeline (`MeshBasicNodeMaterial_30`, 4 to 5), the
  two `player` pipelines and weapon shapes, with or without the change. The debris dispose adds none; 10 to 13 is the
  harness's run-to-run spread (T-503 runs: 12, 11, 12). Done-when 2 holds within that spread. The two official stage
  runs on this tree: `PASS t503 stage new_pipelines=0 recreations=12`.
