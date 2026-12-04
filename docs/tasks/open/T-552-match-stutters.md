# T-552 Match stutters

- **Goal** G1, WebGPU renderer.
- **Oracle** A recorded guest-room match of Pro CPU seats at the onboarding "Modern graphics" preset with Ultra textures: the frame-time log beside the event log shows no long frame tied to a weapon selection, a shot, a teleport, an explosion, a death, or a care package spawning or exploding.

## Objective

The owner sees many stutters in a web match (owner, 2026-12-04), mainly when anyone selects a weapon, a weapon shoots, someone teleports, a projectile explodes, someone dies, and a care package spawns or explodes. Record frame times against the events that just happened and against the network requests, find each cause, and fix it.

## Done when

- A debug-build capture writes one JSON-lines log of frame times, long frames, game events, network requests and GPU pipeline or texture creations, driven by console commands, never by clicking panels.
- A harness creates a room as a guest, fills it with Pro CPU seats, plays at the "Modern graphics" preset with Ultra textures on the real GPU and saves the log under `work/stutter/`.
- Each listed event has a measured cause, or a measurement showing it does not stutter.
- Each cause is fixed and the same capture shows the long frames gone, with before and after logs kept.
- A production build contains none of the capture code (INV-LEVERS-002).

## Attempt log

### Attempt 1: 2026-12-04, re-analyst (Claude Opus 5.5): capture, harness, diagnosis (no fixes)

- **Tried:** a debug-build stutter capture (`window.botzin.stutter`: `start`, `stop`, `mark`, `status`, `dump`;
  `apps/game/src/debug/stutter-capture.ts`, `stutter-log.ts`). The shell installs it behind the literal build gate and
  `?debug` before the GPU device exists (`shell/Game.tsx`). The match feeds it from `loadDebugParts`: frames, the tick
  fan-out's `tap` and the pipeline audit by cause (`scenes/match/scene.ts`, `tick-fanout.ts`). It records frames in
  preallocated rings, game events with ticks, field items, inputs, LoAF/longtask, slow inputs, resource timing, GPU
  creations and uploads (repeat creations with a 60-frame stack), decodes, and every backend pipeline with its
  object, material, pass and loading/play phase. Nothing goes to the console; `dump` pages the JSON lines out after
  `stop`. Harness `apps/game/e2e/stutter.ts` (`test:stutter`): guest login, onboarding Modern, Texture quality Ultra,
  NOVICE room, 9 Pro CPUs, real clock, real GPU, the guest's seat on `script=fire`. Analysis
  `apps/game/e2e/stutter-analysis.ts` + `stutter-analyse.ts` (`test:stutter:analyse`). `e2e/browser.ts` gained
  `extraArgs` (switches appended to the real-GPU flags). Spec: `docs/specs/game/scenes/validation.md` "Measurement" and
  Covers.
- **Oracle:** `bun run e2e/stutter.ts --out work/stutter/before --seconds 420` → `PASS`, nvidia/ampere, 50,035 frames;
  `bun run e2e/stutter-analyse.ts work/stutter/before/capture.jsonl`. Unit tests: `src/debug/stutter-log.test.ts`
  (3) and `e2e/stutter-analysis.test.ts` (3) pass; eslint and `tsc --noEmit` clean on `apps/game`; doc-links check PASS.
- **Output:** 52 long frames (≥ 25 ms) in 420 s. 45 of them had under 20 ms of frame CPU and no long script, and 42
  came within 600 ms after a `createRenderPipeline` burst (16 of 17 bursts). First weapon select 55 ms, first shot
  100 ms, first explosion 104 ms, first care package 74 ms, deep-water death and respawn 52–107 ms (whole post chain
  rebuilt). Later occurrences stay at the 9 ms baseline. Teleport never happened (sim debug commands are sandbox-only).
  Pipeline audit (run 3, `work/stutter/before/audit/`): 106 pipelines during loading, 403 during play, 3 of them
  async. 238 pipelines the warm-up compiled were built again in the first 400 ms of play. Production build: no
  capture code or marker in `dist/` (only the optional `stutter` field name in the `scene` chunk); the marker is
  added to the `e2e/levers.ts` bundle check. Report: `work/stutter/before/report.md`.
- **Learned:** almost every stutter is a pipeline first compiled in play. Combat content loads after `scene:ready`, and
  a normal match's stage holds bots only. Each new material also compiles its pre-pass variant and rebuilds the SSAO
  pipelines, because every lit material re-runs `SSAONode.setup`. A drowning death or a respawn rebuilds the output
  graph (trigger not yet named). The center-print atlases (9 MB) are re-fetched for every message, but stall only the
  first time.
- **Next:** fix in the report's order: a warm-up queue with `compileAsync` that everything loaded after ready registers
  with; the AO sampled without re-running `SSAONode.setup`; name and remove the death/respawn graph rebuild (the
  60-frame stacks are recorded now); pooled bot views; then capture `work/stutter/after/` with the same harness.

### Attempt 2: 2026-12-04, fix round: workers A, B, C and D, integration E

- **Workers and models:** A warm-up queue and whole-roster stage (Claude Opus 5.5); B fixed output graph and AO sampled
  as a texture (Codex gpt-6.2-astra); C pooled fades through kept twins and parked bot views (Claude Opus 5.5); D
  center-print glyph sheets cached once per page (Antigravity Gemini 4 Neon); E integration and the rest, this entry
  (Claude Opus 5.5). Reports: `work/stutter/fix-{a,b,c,d}/result.md`, `work/stutter/after/result.md`.
- **Owner decision (2026-12-04):** "It's ok if loading takes longer." The warm-up therefore has no time budget (the 2 s
  optional frame and the 8 s deadline are gone) and the loading screen waits for the warm-up queue to drain
  (`docs/specs/game/engine/shader-warm-up.md`, "The step").
- **Tried (E):** one owner per kept object in the driver: stage bots are parked views (with their fade twins and drones),
  everything else the stage releases is the kept list, the weapons the stage mounted included; a restart (`clear`)
  parks the live bots, last first, and keeps both, `dispose` frees both (`driver.retained()`, debug
  `resources().entityViews`). `pipeline.compileAsync(object)` (`render-kit/stack/compile-object.ts`) compiles one object
  against the scene pass and the pre-pass with each pass's target, MRT, switches and context node, as r187
  `PassNode.compileAsync` does; the pass context stays on the renderer only inside the object's work items. The warm-up
  queue uses it, one entry at a time, with the live shadow flags. The Modern particle layers are dressed before the
  warm-up (`pipeline.dressParticles()`): the periodic dressing sweep had rebuilt five weapon layers' programs in play.
  The stage asks for every drone (`STAGE_DRONES`), steps the driver by zero seconds so drones draw, waits for drone
  shapes, and places each definition's first opaque and faded bot first. Fade twins take their mesh's layers (a fading
  bot drew no projected shadow when its twins were made after its slot). The materials e2e check accepts B's fixed
  underwater composite stage.
- **Oracle:** `bun run test:stutter --out work/stutter/after --seconds 420` → `PASS`, nvidia/ampere; analysis
  `work/stutter/after/analysis.md`; teleport `work/stutter/after/teleport/`; restart check `bun run e2e/run.ts --mode
restart` (`work/stutter/after/restart-*.log`). Unit tests beside every edited file, `tsc --noEmit`, eslint, prettier
  and the doc-links check pass; `bun run test` in `apps/game` fails only on tests that read `work/` files this worktree
  lacks (ENOENT; they pass at `2d87bc2f` in the main checkout).
- **Output:** pipelines during play 403 → 34 (420 s), loading 106 → 286; warmed-then-rebuilt 238 → 31. No pipeline
  within 500 ms of a shot, explosion, teleport, care package spawn or explosion. Five remain beside owner events: the
  River's two sides at a deep-water death, and a weapon's projected-shadow bitmap levels at a select or a spawn fade.
  Frames over 40 ms: 29 → 4; the longest 280.5 → 71.0 ms. Center-print sheets during play 288 requests (219 MB) → 0.
  Loading: room filled → match ready 4 s → 10 s. Report: `work/stutter/after/report.md`.
- **Learned:** in r187 a pipeline lives only while a render object uses it, and a render object dies when its key
  changes. So the stage must hand over its live objects (parked views, the kept list), and any material switch in play
  (a side flip, a dressing sweep, a transparency flip) frees the other variant. This round's display paced the window
  at 30 Hz for long stretches (33.3 ms frames, CPU 8 ms); frame timing needs a quiet display.
- **Next:** the River as two meshes, one per side; find why the stage's bots draw no projected-shadow bitmap; warm the
  FSR1/RTT chain over successive frames; then a timing run on a display that does not pace the window.

### Attempt 3: 2026-12-04, worker F (Claude Opus 5.5): the 30 Hz stretches

- **Tried:** a control on one machine state (`work/stutter/control/`: 6fee4df8 10 frames of 32–35 ms in 150 s,
  bca59259 1,186) refuted the compositor-pacing reading of Attempt 2. Bisect with 150 s captures: C 3, A 0, B 3, their
  merge f9ca1a36 1; E (bca59259) is the first bad commit. A/B inside E: particle dressing 1,326, stage drones and slot
  order 1,536, **queue without a compile 0**, plain `renderer.compileAsync(object, camera, scene)` 2, scene pass only
  1,039, pass state without samples and size 1,107, without the context node 1,148, sync pipeline creation 1,328,
  restoring the target and MRT that r187 work items leave on the renderer 1,173.
- **Oracle:** `bun run test:stutter --out <dir> --seconds 150` (real GPU, nvidia/ampere) and
  `work/stutter/pacing/count.ts`; per-pass GPU from `window.botzin.perf.snapshot` with the Inspector
  (`work/stutter/pacing/head-perf/perf.jsonl`).
- **Output:** the match's warm-up queue compiles nothing (`scene.ts`); `compile-object.ts`, its test and
  `pipeline.compileAsync` are removed; `shader-warm-up.md` "The queue" says why. Fixed tree, 150 s: 0 frames of
  32–35 ms in 18,684 (HEAD 1,186 in 14,676), 1 over 40 ms; pipelines in play 20 (HEAD 26), loading 194 (HEAD 277), no new
  kind in the play list. Results: `work/stutter/pacing/result.md`; `work/stutter/after/report.md` "Frame timing"
  corrected.
- **Learned:** inside a stretch the CPU stayed at 6–7 ms and every GPU pass slowed by the same factor (all passes 2–4 ms),
  so the frame waited on presentation, not on work it measured. Compiling shapes against the scene pass's target and MRT
  in the queue caused it; why is not determined (a Chrome GPU-process trace did not finish). Measure frame timing
  against a control on the same machine state before blaming the display.
- **Next:** the restart check (`e2e/run.ts --mode restart`) and the teleport mode on the fixed tree; the open items of
  Attempt 2.

### Validation (2026-12-04, Claude Opus 5.5 re-architect) - FAIL

- **Citations.**
  - The report's counts, recounted from `after/capture.jsonl`, `after/teleport/`, `pacing/fixed/` and
    `final/teleport/` (`work/stutter/validator/recount.py`), match: 286/34 pipelines, 22 in the first 400 ms, 5 beside
    owner events, 0 at shots, explosions and items.
  - One mislabel: the 314.2 s weapon bitmap follows a spawn, not a select.
  - CenterPrint keeps 477a80d0's anonymous CORS. Sheet requests in play: 0.
  - doc-links: `PASS doc-links check: 9897 citations in 2153 files, 630 Covers entries, 0 broken`.
- **Oracle.**
  - `work/wt/stutter/work/runs/3988e983-0249e69df4ec9b8c/`, valid for HEAD.
  - `classic.result` "5/10 PASS, 2 FAIL, 3 SKIP"; on main with its inputs, 8/10. Row 10 "`pipeline()` CHANGED" comes
    from ed277bd6: the seam's `describe(true)` adds `lastRebuildAt`. Row 1 is a stale golden, older than the branch.
  - `e2e.result` "FAIL game e2e": the same failures as the f9ca1a36 run, apart from fixed stage checks. Most are
    missing inputs or older than the branch, but the allocation site `ambient.ts:752 sample.updateBefore` (11.3 kB per
    frame) is B's new code.
  - `e2e-levers.result` "PASS game e2e": 90 production files, 0 hits (INV-LEVERS-002).
  - Unit: the 6 failing files pass on main (70/70).
  - 30 Hz: `pacing/fixed` 0 frames of 32–35 ms (6fee4df8: 10); `final/teleport` 2.
- **Frames.**
  - Viewed `validator/classic-tick0-6fee4df8.png`, `classic-tick0-head.png` and `classic-shot-head.png`. Classic tick0
    on HEAD against 6fee4df8 is within 1 LSB (2,612 px).
  - No Modern pair exists, and no frame of the explosion, teleport fade, respawn or underwater states on either commit,
    so the fading bot's shadow is unverified.
- **Diff.**
  - The 30 Hz mechanism is in the workers' own `console.json`: every 30 Hz run logs 1,000 `Texture "local-lights"`
    usage-conflict errors and 2,000 invalid command buffers, and every clean run logs 0. Removing the compile is
    sound, but no guard stops it returning (`test:stutter` passes with those errors).
  - The `clear()` and `dispose()` ownership is sound in code and unit tests, but leaving to the menu and starting a
    second match was not run.
- **Verdict.** FAIL. The next attempt must:
  - fix Classic row 10 without loosening it;
  - accept or remove the `ambient.ts:752` allocation site;
  - make 6fee4df8/HEAD frame pairs (Modern and Classic: idle, shot, explosion, teleport fade, respawn, under water);
  - run a two-match menu round trip on different maps and rosters with renderer memory back at its baseline;
  - make the stutter harness fail on GPUValidationError.
  
  Full notes: `work/stutter/validator.md`.

### Attempt 4: 2026-12-04, re-analyst (Claude Opus 5.5): the validator's five gaps

- **Classic row 10.** `describe()` is back to what it was before the branch; the rebuild count and time moved to
  `pipeline.graphHistory()`, read through the new seam member `match.pipelineGraph()` (recorded in `e2e/match-seam.ts`).
- **AO allocation.** The 11.3 kB per frame is three's own render work for the SSAO quads (`Renderer.render` →
  `getDynamicCacheKey` → `LightsNode.getCacheKey(true)`, render contexts, pass descriptors), the same work as before
  the branch, when `PassTextureNode.updateBefore` drew the pass under the accepted `render` engine entry. B's port
  closure stood between the node frame and `SSAONode.updateBefore`, so the gate charged it to port code. The sample
  node now takes the pass's own `updateBefore`, bound once at build; no material rebuilds the SSAO pipelines.
- **WebGPU guard.** `test:stutter` drains agent-browser's bounded console at every look and FAILs on any
  GPUValidationError, out-of-memory or internal error, uncaptured device error or invalid command buffer, printing the
  first (`webgpuErrorsOf`, unit-tested on the logged `local-lights` texts).
- **Frames.** `e2e/look-pairs.ts` poses a Modern sandbox match (owner's medium settings, fixed 0.87 scale, manual
  clock, fixed cameras) in six states and reads each back; `--app` serves another checkout.
- **Matches.** `e2e/match-memory.ts` alternates two maps and rosters three times, by page (menu round trip) and by
  `loadScene` in one page (`reloadScene(search)`), and compares each visit with its match's first; `--plant` is the
  positive control.
- Evidence, run records and frame pairs: `work/stutter/round2/result.md`.

### Validation, second pass (2026-12-04, Codex re-architect) — FAIL

- **Q3 FAIL.** Viewed all six Modern states in both base captures and both HEAD captures, plus the diff panels and teleport crop. Above eight levels, shot is 53 pixels versus 52 on the base repeat, underwater 17,741 versus 15,603. Almost all underwater differences lie in the top 100 rows. One repeat cannot establish the claimed noise bound. Teleport is bit-identical with the terrain visible through the fading bot and its shadow visible to the left.
- **Q4 PASS for the branch changes.** Classic row 10 passed at committed HEAD. An independent row 1 run at the branch parent reproduced shot 22 LSB and tick zero 21 LSB. Pre-branch and final AO heap samples both fall under the accepted three.js updateBefore called by scenePass.updateBefore. The intermediate ambient closure changed attribution. The gate and allowances have no diff, and both copies of the goldens match.
- **Q6 PASS.** Five in-page scene switches exercise driver disposal of kept and parked views. Across all 12 visits only cumulative GPU builds vary within a given path and map. Four return visits fail with the leak planted.
- **WebGPU guard PASS on replay.** The historical console yields 1,000 WebGPU errors and the final 150-second run records zero. A failed console read can still be swallowed.
- **Evidence.** Full report and log paths in `work/stutter/validator-2.md`. Fresh records under `work/runs/91891bdb-0249e69df4ec9b8c/` and the independent baseline checkout `work/validator-base-UJ0P1d/work/runs/`. Doc links passed with zero broken links.
