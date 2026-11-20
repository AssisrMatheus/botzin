# T-420: The canvas HUD (radar, wind compass, plates) follows the UI scale

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** a test of the canvas HUD's layout (`scenes/match/hud/`) that sets the user's UI multiplier on the bus to
  1.25 and reads the radar's and the wind compass's drawn size and anchor, and the plates' text size: each is 1.25 times
  its size at 1 and stays at its site; at 1 every value equals today's (the Classic goldens unchanged); `e2e/run.ts
--only dev:match` and `--mode allocation` pass (no allocation added on the frame path)
- **Attempts:** 0/3
- **Depends on:** T-415

## Objective

Make the radar, the wind compass and the player plates grow and shrink with the DOM HUD's UI multiplier, as ADR 0035
Decision 5 says, so the canvas HUD and the Solid HUD keep the same size at every zoom step.

## Done when

- [ ] The canvas HUD reads the UI scale through one seam (`readUiScale(layer)` on the HUD's scale layer, or the bus's
      `settings.userScale` times the Classic base), read on a change, never per frame
- [ ] Oracle passes; `docs/best-practices/ui.md` "What stays in the canvas" says it is wired

## Notes / evidence

- T-414 found the claim in `docs/best-practices/ui.md` unwired; T-415 checked: the canvas HUD sizes itself from the
  4:3 Classic box (`classicBox(...).scale`, ADR 0023: `scenes/match/hud/nameplate-rules.ts:40-74`, the radar's
  `radarRadius(css.width, ...)` in `scenes/match/hud/radar.ts:385`, the rules in `shell/hud/radar-rule.ts` and
  `shell/hud/classic-layout.ts`) and never reads `readUiScale` or `settings.userScale`, so at a multiplier other than 1
  the DOM HUD changes size and the canvas HUD does not.
- Not a small change: three canvas elements, their anchors (the radar and compass sit at fixed 800x600 sites), the
  plates' text atlas sizes, and the allocation rule on the frame path; T-415 corrected the sentence instead.
- ADR 0035 Decision 5 (the one seam), ADR 0023 (the Classic box), ADR 0040 (the HUD reads no per-frame value).

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-20, at `b9e678b`)

- Seam: `apps/game/src/scenes/match/hud/ui-zoom.ts` (`createUiZoom`). `follow(bus)` reads `settings.userScale` at
  `wire` and in a bus state subscription (the unsubscribe is on the HUD's disposer); `sync(viewport)` recomputes
  `classicZoom` only when the multiplier or the stage's CSS size changed. `hud.ts` calls `sync` in `update`, `render`
  and `warm` (a number compare per frame) and, on a change only, `setZoom(zoom)` on the radar, the wind arrow and the
  plates.
- Rules (`shell/hud/classic-layout.ts`): `classicZoom` = the DOM layer's `uiScale({ base: box fit, user })` over the
  fit (the same clamp as the layer); `zoomedRect` keeps a control at a corner of the box the way `hud-layout.ts`
  anchors the DOM elements (size x zoom, corner offset x zoom; exactly `relativeRect` at zoom 1). `radarRect` keeps
  `top-right` (`RADAR_SITE`), `windArrowRect` keeps `bottom-right` (`WIND_ARROW_SITE`). Plates: `plateDrawScale` =
  box scale x zoom on a new `box.w` uniform; the projected point is still cut to the box grid, so plates grow about
  their point. The radar's points grow by the zoom. No new GPU resource or atlas.
- Tests: `scenes/match/hud/ui-zoom.test.ts` (9 tests: bus 1.25 to zoom 1.25 and back, unsubscribe, clamp; at 1 the
  rectangles equal the pre-T-420 formula on 6 stages; at 1.25 the size is 1.25x with the corner offset 1.25x; canvas
  within one box pixel x zoom of the DOM anchoring at 0.75/1/1.25/1.5; plate draw scale 1.25x) and two tests in
  `hud.test.ts` ("the UI scale (T-420, ADR 0035 Decision 5)"). `pnpm --filter @botzin/game test` 2197/0 + DOM 22/0;
  `tsc` clean; ESLint clean on the changed files; `doc-links check` PASS, 0 broken.
- Browser, real GPU (`ADAPTER [real] ... nvidia/ampere` in each log): `e2e/run.ts --only dev:match` PASS
  (`work/t-420/dev-match.log`); `--mode allocation` PASS (`work/t-420/allocation.log`); `e2e/classic.ts` 10/10 PASS, no
  golden touched (`work/t-420/classic.log`).
- Docs: `docs/best-practices/ui.md` "What stays in the canvas", `docs/specs/game/shell.md` "HUD scale",
  `docs/specs/game/scenes/match.md` "The HUD" and Covers. Not in scope and so not edited: ADR 0035 Decision 5's
  "_Pending T-420_" note and `docs/specs/ui/behaviours.md` "The canvas HUD seam" (it names `readUiScale`; the seam built
  is the bus multiplier times the Classic base, the alternative the task allows).

### Attempt 2 (re-analyst, 2026-11-20): tests that read what each overlay draws

- Why: the validator (`work/t-422/validator.md`, T-420) failed attempt 1 on missing tests only: five mutations of the
  overlays stayed green because the tests read the rules, not the overlays. No code changed in this attempt.
- New tests, each building the real overlay without a GPU, as its file's other tests do (no new seam):
  - `hud/radar.test.ts` (new; `fetch` and `createImageBitmap` stubbed, a renderer stand-in keeps the drawn scene):
    "at zoom 1 the box, the base quad and the centre point are today's"; "at zoom 1.25 the box, the base quad and the
    points are 1.25 times their size and keep the top-right corner" (reads `layer.show`'s box, the base quad's
    `scale`, the centre point's instance matrix).
  - `hud/wind-arrow.test.ts`: "at zoom 1 the box is today's: the control inside the 4:3 box"; "at zoom 1.25 the box
    is 1.25 times its size and keeps the bottom-right corner" (reads `layer.show`'s box).
  - `hud/nameplate.test.ts`: "at zoom 1 the text and bar corners and the point's grid are the box's scale, as today";
    "at zoom 1.25 the text and bar are 1.25 times their size while the point keeps its grid (its site)" (walks the
    bar mesh's `vertexNode`, shared with the glyphs: the uniform component each `offset` coordinate is multiplied by,
    and the one the projected point is cut by).
- Mutations, each applied alone, the test file run, the file restored and its sha256 checked (`/tmp/t420mut.py`):
  1. `nameplate.ts` draw scale without the zoom (`plateDrawScale(classic, 1)`): red, the plates' 1.25 test.
  2. `nameplate.ts` corners use `box.z`: red, the plates' 1.25 test.
  3. `radar.ts` `radarRect` without the zoom: red, the radar's 1.25 test.
  4. `wind-arrow.ts` `windArrowRect` without the zoom: red, the wind compass's 1.25 test.
  5. `radar.ts` point sizes without the zoom: red, the radar's 1.25 test.
- The deviation from today at multiplier 1 has two ends, both following the DOM layer's 0.5..3 clamp: below a 400x300
  CSS stage (box fit under 0.5) the canvas HUD is larger than before, and above a 2400x1800 CSS stage at DPR 1 (box fit
  over 3) it is smaller (zoom 3 / fit, about 0.83 at 3840x2160, where the fit is 3.6). The Classic goldens (1280x720)
  are inside both ends.
- ADR 0035's status line now says Decision 5's canvas reading is built (T-420).

### 2026-11-20 validator (Opus re-architect) and orchestrator

- **Validator, first pass** (`work/t-422/validator.md`): code right, frame path clean (three number compares a frame),
  subscription released, `dev:match`, allocation and Classic 10/10 PASS on its own runs; FAIL on tests only: five
  mutations in the overlays stayed green. The deviation at multiplier 1 (the DOM layer's 0.5 to 3 limit) is acceptable.
- **After attempt 2, orchestrator:** applied three of the five again independently (`radar.ts` rectangle without the
  zoom, radar points without the zoom, `nameplate.ts` draw scale without the zoom): each red in the new tests, clean
  tree green. Attempt 2 changed tests only, so the validator's browser runs stand. Moved to `done/`.
