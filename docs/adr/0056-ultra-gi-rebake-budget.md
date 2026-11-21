# 0056. Ultra GI rebakes spend the latency-bound slice: about 2.6 GPU ms per frame for about 1.3 s, on a lighting event only

- **Status:** Proposed (re-architect, T-466, 2026-11-21); needs the independent review
- **Date:** 2026-11-21

## Context

- Probe GI at GI quality `ultra` (T-464, [ADR 0054](0054-probe-gi-storage-and-gather.md)) bakes in 223 GPU ms on the host
  (RTX 3070, 2560x1440, GPU wall to `onSubmittedWorkDone`; `T-464` "Measured (attempt 2)"). At `high` the bake is 87 ms.
- A rebake after a load is chunked by the lighting rebake scheduler ([ADR 0028](0028-event-driven-lighting-rebakes.md)
  Decisions 5 to 9; `apps/game/src/render-kit/stack/features/lighting-rebake.ts`): `rebake.frameBudgetMs` 1 ms per frame,
  raised to meet `rebake.maxLatencyMs` 2,000 ms from the debounced start to the end of the 600 ms blend. For the
  `ultra` bake that raise lands at about 2.6 GPU ms per frame (handoff `2026-11-20-modern-rendering-2.md`, "Known
  issues"): 223 ms over the roughly 1.25 s left after the 150 ms debounce and the blend, about 75 to 125 frames at 60 to
  100 fps.
- Rebakes run on lighting events only (ADR 0028 Decision 2, the owner's "it wont be per frame or on real time"): a sky,
  sun or weather change. In this milestone those are render-side levers (the simulation's `SkySetting` is deferred,
  `T-450` "Scope rules"); a match in play raises none. The load bake is not chunked.
- Headroom at every setting's highest level, 2560x1440, shared machine (`work/t-450/validator-wave-b.md`, wave-B-max
  with Reflection `high`): GPU frame p50 6.6 to 10.0 ms and p95 7.1 to 13.7 ms against the 12.5 to 14.3 ms of the 70 to
  80 fps target ([ADR 0050](0050-per-setting-graphics-levels.md)). The later all-highest frame (`2026-11-20-modern-rendering-2.md`):
  6.0 to 9.1 ms median on four sinks.

## Decision

1. GI quality `ultra` keeps its bake as built and the scheduler's defaults (`frameBudgetMs` 1, `maxLatencyMs` 2,000,
   `blendMs` 600): a rebake spends the slice the latency bound asks for, about 2.6 GPU ms per frame for about 1.3 s.
2. No per-level budget is added: the scheduler stays one rule for every entry (ADR 0028 Decision 6).
3. On a device with less headroom, Auto render scale (T-456) absorbs the transient; a fixed budget per device is not
   built.

## Why

- **Lower the slice to 1 ms (rejected).** 223 chunks of work at 1 ms take about 3.7 s, past the 2,000 ms bound: the
  bound would have to rise to about 4.5 s, so the scene shows the old lighting for three seconds after the event that
  changed it. ADR 0028 Decision 9 set the bound so a change reads as the event's result.
- **Cut the ultra bake (fewer rays or probes, rejected).** T-464's oracle measured the ultra look on that bake (bleed
  1.558, leak ratio 0.095, `T-464` attempt log); a cheaper bake is a different level, and `high` (87 ms) already is that
  level.
- **Bake on another queue (not available).** r187's WebGPU backend submits to one device queue; there is no async
  compute queue to hide the work behind the frame.
- **Cost of the choice.** At +2.6 ms the p50 frame stays inside the 70 fps line on every measured sink (at most
  12.6 ms); metalworld_2's p95 (13.7 ms) reaches about 16.3 ms, about 61 fps, for the length of one rebake. A transient
  dip of one to two seconds after a discrete lighting event is accepted; steady play pays nothing.

## Consequences

- A future in-match lighting event (the simulation's `SetSky`, roadmap M-19) inherits a 1 to 2 s rebake dip at `ultra`.
  If such events become frequent (more than one every few seconds), this decision is revisited with a per-level budget.
- The numbers above are from a shared machine; the closing timing run (T-466 part 2) re-measures the dip with the
  Inspector under a `sky` lever change.
- `rebake.frameBudgetMs` and `rebake.maxLatencyMs` stay levers (INV-LEVERS-001); tuning them is a lever change, not a
  new decision.
