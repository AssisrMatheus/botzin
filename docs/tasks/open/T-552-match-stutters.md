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
