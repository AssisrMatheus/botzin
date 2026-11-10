# T-199: Sun flare quad shows as a light rectangle at a low sun

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when, on `?map=iceland` (sun elevation 15), no hard-edged light rectangle from the sun flare is
  visible (frame beside `work/t-185/original/frames/snow-real.png`, viewed, 95%), the flare's size, fade and
  occlusion follow the original's flare code at every elevation (cited; T-110), world_1's flare is unchanged
  (Classic 10/10), and `test:e2e`, `test:e2e:mvp` 7/7 twice and the completion line pass (orchestrator runs the suites).
- **Attempts:** 0/3
- **Depends on:** T-193

## Objective

The sun flare draws without a visible quad outline at the snow map's low sun, as in the original.

## Done when

- [ ] Cause found and cited (port `sun-flare.ts`, the original's flare code)
- [ ] Fixed; frame viewed beside the original's
- [ ] Suites pass (orchestrator)

## Notes / evidence

- Found by T-193 (2026-11-09): on `iceland` a lighter rectangle sits in the sky right of the mountain, about x 575-820,
  y 260-350 of `work/t-193/frames/iceland.png`. It is the sun flare's quad (`sun-flare.ts`, T-110): its projected
  outline matches the box and it moves with the camera. iceland's sun is at elevation 15 (world_1: 25); the flare code
  is unchanged (`docs/research/second-map.md`, "Renderer environment (T-193)").

## Questions

## Attempt log
