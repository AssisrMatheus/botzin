# Frame stalls and allocation (T-158)

Findings of T-158, measured with CDP traces, CPU profiles and heap sampling in the e2e browser (SwiftShader, so causes but not real-GPU timings). Full stacks, file:line and numbers: [`docs/tasks/open/T-158-frame-stalls-and-allocation.md`](../tasks/open/T-158-frame-stalls-and-allocation.md) "Notes / evidence"; raw runs in `work/t-158/`.

- **A 2D canvas as a three.js texture source stalls the main thread.** `copyExternalImageToTexture` from a GPU-accelerated canvas reads it back from the GPU and waits: 170 to 340 ms for a 64x25 plate. A `DataTexture` written in place costs nothing. A `willReadFrequently` canvas (the font atlas) is a CPU canvas and is cheap.
- **A value the bus rebuilds every tick must not drive React directly.** `useGameStateWhere` plus an equality function over the displayed text keeps the HUD from rendering 31 times a second; the dev build's `jsxDEV` and `logComponentRender` made it half of all allocation.
- **Hidden objects compile on first use.** three.js skips invisible and zero-instance objects, so their pipelines and TSL node graphs are built in the first frame that shows them. Warm-up draws one frame with them revealed and uncullable (`warm` on effects, statics, scene objects, nameplates).
- **Per-frame allocation is mostly three.js's.** About 90 to 100 KB per drawn frame in the dev browser, about 85% in `pipeline.render` per object. Measure it with `?match&clock=manual` (no ticks), whose frames isolate it from the per-tick work at any frame rate; `e2e/allocation.ts` does.
- **The periodic stall is probably a scavenge (`HYPOTHESIS`).** Young generation at most 16 MB per semi-space, allocation about 16 MB/s, period about 1 s. Not observable on SwiftShader; the real-GPU re-measure decides.
- **`Math.hypot` boxes its arguments and its result;** `Math.sqrt` of the sum does not.
