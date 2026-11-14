# T-311: Port captures are raw sRGB, like the original's

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when every port frame the harnesses score (`apps/game/e2e/map-capture.ts`, `classic.ts`, and any other
  harness that writes a PNG for `frame-compare`) holds sRGB values with no display colour management, on both adapters:
  a probe page draws a constant colour (for example `(0.2, 0.6, 0.6)` = sRGB `(51, 153, 153)`) on the WebGPU canvas and
  the scored PNG reads exactly that value on the RTX 3070 (`nvidia/ampere`) and on SwiftShader (a unit or harness test
  with run records); the original's capture path is shown to be raw sRGB too (`work/t-229/provenance.md`: Xvfb `:229`,
  `import -window root`, cited); and the game's renderer is not changed.
- **Attempts:** 0/3
- **Depends on:** T-306

## Objective

On the real GPU the agent-browser screenshots carry an embedded "Display P3 Gamut with sRGB Transfer" ICC profile, and
`map-capture.ts:578` / `classic.ts:605` keep the pixel values but drop the profile, so `frame-compare` reads P3 numbers
as sRGB (T-310 validation, 2026-11-14: unconverted `(82, 151, 152)` is sRGB `(51, 153, 153)` through that profile).
SwiftShader screenshots carry no profile. Owner (2026-11-14): captures of the port and the original take the same colour
path, both raw sRGB preferred.

## Done when

- [ ] The original's capture path cited as raw sRGB
- [ ] Port captures read the probe's exact sRGB value on both adapters (test, run records)
- [ ] `map-capture.ts`, `classic.ts` and every scoring harness use it; renderer untouched
- [ ] T-306's maps re-scored on the real GPU (one record per map) for T-310 and T-307 to read

## Notes / evidence

- Two ways (pick by evidence, say why): force Chrome's output colour profile to sRGB for the harness browsers
  (`--force-color-profile=srgb` in `apps/game/e2e/browser.ts`; T-310 saw no effect from it in one probe: find why), or
  convert each screenshot to sRGB by its embedded profile before it is written and scored. Read the canvas texture
  instead of a composited screenshot only if neither works.
- Real-GPU Classic goldens (`work/t-091/classic-golden-rtx3070-*`) were blessed from P3-encoded screenshots; they will
  move, and re-blessing needs the owner (show both frames).
- Evidence: `work/t-310/out/probe7-real/`, `work/t-310/out/fix4-real-world_3/ship-bubbles.800.png`.
- Write paths: `apps/game/e2e/browser.ts`, `map-capture.ts`, `classic.ts` (only after T-274 reports: it runs Classic
  now), their tests, `tooling/frame-compare` if it must read profiles, `docs/architecture/validation.md` (capture
  colour rule), `work/t-311/`.

## Questions

## Attempt log
