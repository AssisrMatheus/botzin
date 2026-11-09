# T-184: Bot splash, foam and bubble emitters in water

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when the bot's water emitters (`PlayerSplash*`, foam and bubbles, `player.cs:460-472,643-645`, and
  the stock Player water rules they feed) are ported with the original's datablock values and trigger rules, shown by
  Bun or Rust tests against the cited values; and `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 twice and the
  completion line pass (orchestrator runs the suites).
- **Attempts:** 0/3
- **Depends on:** T-183

## Objective

A bot entering, moving in or sitting under water shows the original's splash, foam and bubble effects.

## Done when

- [ ] Trigger rules and datablock values cited (scripts, stock Player water code checked against the binary)
- [ ] Ported with tests against the cited values
- [ ] Underwater camera look (eye submerged: surface culling, fog or tint) ported from the original's rules, or shown absent in the original, cited
- [ ] Suites pass (orchestrator)

## Notes / evidence

- Found by T-183 phase 1 (2026-11-09): the port has none of `PlayerSplash*`, foam or bubble emitters
  (`player.cs:460-472,643-645`). Owner report that led there: effects that should play underwater must play.

- **Underwater camera (T-183 frames, 2026-11-09):** a camera 29-35 m under `WORLD_1_WATER` (surface z 43.21) shows
  no water at all: the port has no eye-submerged handling (`research/sky-water.md:278-280`). The original culls the
  surface by `EyeSubmerged` (`fluidRender.cc:133`) and flattens it near the camera (`fluidQuadTree.cc:845-887`); its
  underwater colour or fog is unverified (HYPOTHESIS; `WaterBlock` fields `world_1.mis:865-890`). Frames:
  `work/t-183/frames/water-*.png`.

## Questions

## Attempt log
