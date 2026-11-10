# T-200: Sky haze band too dark (frame alpha below 1 over the fog bans)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the haze band over the mountains matches the original's brightness on both maps at 95%
  (frames beside `work/t-185/original/frames/snow-real.png` on iceland and a world_1 capture of the original under
  `work/*/`, viewed), the frame's alpha handling follows the original's opaque framebuffer (cited), world_1's Classic
  rows are re-blessed only for this cause with the frames viewed, and `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7
  twice and the completion line pass (orchestrator runs the suites and owns any re-bless).
- **Attempts:** 0/3
- **Depends on:** T-199

## Objective

The sky's haze band draws as bright as the original's: the frame's alpha no longer darkens it through the premultiplied
canvas.

## Done when

- [ ] Cause cited (port `sky.ts` fog bans, canvas alpha mode; the original's framebuffer)
- [ ] Fixed on both maps; frames viewed beside the original's
- [ ] Suites pass (orchestrator)

## Notes / evidence

- Found by T-199 (2026-11-09): the sky's fog bans (`sky.ts:161-163`) leave the frame's alpha below 1 over the hazy
  mountains, and the canvas is drawn premultiplied (`WebGPUBackend.js:354`), so that band reads darker than the
  original's (172 against 196 at the same spot) on both maps. The fix (fog bans or an opaque canvas) changes world_1's
  look, so it needs its own task and a viewed re-bless. `docs/research/scene-objects.md` "Frame alpha (T-199)".

## Questions

## Attempt log
