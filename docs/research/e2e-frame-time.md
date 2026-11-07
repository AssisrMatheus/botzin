# Dev match frame time in the e2e browser (T-138)

Measured 2026-11-07 with `work/t-138/probe.ts`, `probe2.ts`, `timing3.ts` (rAF intervals, `performance` measures).

- **Adapter:** the e2e browser renders on SwiftShader (`navigator.gpu.requestAdapter().info`: vendor `google`,
  architecture `swiftshader`), a software adapter. CPU per frame is small (`botzin:render` 2-3 ms, sim 0-1 ms); the
  frame interval is GPU time: 333-417 ms at 1280x720, 167 ms at 640x360 (not 4x less: fixed per-pass cost).
- **Where the GPU time goes (hiding scene children one at a time, ms/frame, baseline 260):** empty scene (pass target,
  MSAA 4 resolve, output) 89; terrain mesh 66; all other layers 10-30 each; nameplate overlay about 20-30. No single
  cause; it is the software rasteriser. Not changed: the Classic look fixes the samples and the passes.
- **Startup:** the first draws create the pipelines (a 1.3-1.4 s main-thread stall) and the GPU backlog lands after
  the HUD says `ready`. The check starts its window at `ready`, so both stalls sat inside it.
- **Real cause of 50% in `test:e2e`:** the e2e run keeps the first browser open on the demo scene
  (`?debug&clock=manual`) while the match browser runs. That scene drew every frame even with a manual clock, so two
  pages shared one software GPU. Reproduced without e2e: `work/t-138/timing3.ts` (second browser on the demo scene)
  gives 50% fed; without the second page, 68-69%.
- **Fixes (app):** (1) `match-engine.ts` draws two warm-up frames and awaits `queue.onSubmittedWorkDone()` before
  the loop and the ready signal. (2) `engine.ts` stops drawing a manual-clock demo scene once it has not changed for
  4 frames (resize, `setTime`, reset, pause and label changes redraw).
- **Limit:** steady frames of 330+ ms exceed `MAX_FRAME_MS` (250), so fed time cannot pass about 70-75% on this host
  whatever the startup does; raising the cap would change the loop's design (`fixed-loop.ts` comment) and is not done.
