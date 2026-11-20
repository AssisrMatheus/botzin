# 0035. One UI scale for the DOM UI: CSS pixels for DPI, native zoom, a user multiplier, and the Classic 4:3 frame as a base

- **Status:** Accepted (owner, 2026-11-20: "Move to solid instead of react"); proposed (re-architect, T-408, 2026-11-19); Decision 4's zoom handling set to option B by the
  orchestrator in the owner's absence (2026-11-19, T-414; the owner may reverse it); independent review done (T-415 validator, 2026-11-20, `work/t-415/validator.md`: recommends Accept). Decision 5's canvas reading is built through the bus multiplier times the Classic base (T-420: `apps/game/src/scenes/match/hud/ui-zoom.ts`). Amends in part [0023](0023-classic-hud-scales-with-the-frame.md)
  Decision 1 (the mechanism only: `zoom` on a layer instead of `transform: scale` on the frame) once accepted.
- **Date:** 2026-11-19

## Context

- The owner's T-403 brief: the UI must be DPI-scalable; a UI-scale setting comes later; "for now they press
  Ctrl+/Cmd+ to scale up/down, like `../odinlite-game`".
- odinlite (`docs/specs/game/ui/scaling.md`, `packages/react-game/src/hudLayout/hudScale.ts`, `hotkeys.ts:139`) leaves
  DPI and Ctrl/Cmd + and - to the browser: its HUD is sized in CSS pixels and `rem`, so native zoom grows it; an extra
  user multiplier (`--ui-scale`, default 1) is CSS `zoom` on the HUD root, with `--vh`/`--vw` divided by it and
  container queries in place of media queries. It never derives a scale from the display.
- The port today has two fitted rules. `apps/game/src/shell/hud-scale.ts` (`docs/specs/game/shell.md` "HUD scale")
  zooms the HUD by `min(w / 1280, h / 720) x user`, stepped and clamped. ADR 0023 lays the Classic HUD out as the
  original's 800x600 frame (`script:base/client/ui/playGui.gui:8`) scaled by `box / 800` in the largest centred 4:3
  box, on the owner's answer of 2026-11-09 that text covering N% of the screen height in the original covers N% in the
  port.
- Browser zoom by `z` divides the page's CSS viewport by `z` and multiplies `devicePixelRatio` by `z`. A scale fitted
  to the CSS viewport therefore falls by `z` and the UI's size in device pixels does not move: both of today's rules
  cancel Ctrl/Cmd + and - exactly (`packages/ui-behaviours/src/scale/model.test.ts`, "a fitted base cancels browser
  zoom"). A CSS-pixel UI grows by `z` ("browser zoom grows a CSS-pixel UI by the zoom").
- The platform exposes no browser-zoom level apart from `devicePixelRatio`, which multiplies it with the OS display
  scale; the heuristics (`outerWidth / innerWidth`, `screen.width / innerWidth`) differ between engines and break with
  side panels (`HYPOTHESIS`, not measured here; nothing in the port may rest on them).
- `@botzin/ui-behaviours` (T-407) anchors with CSS anchor positioning and percentages, which resolve during layout and
  so compose with `zoom`; its drag code divides by the layer's measured scale.

## Decision

1. **One scale model for every DOM UI layer.** Effective scale = `clamp(base x user, 0.5, 3)` (`uiScale`), in CSS
   pixels per layer unit. `user` is the multiplier, 0.5 to 2 by 0.25 (`clampUserScale`, `stepUserScale`): the seam
   the settings control will drive, persisted by the app as the multiplier only (the effective scale is derived,
   never stored). `base` is chosen per layer (3 and 4). The layer carries `--ui-scale` and `--ui-user-scale` and
   `data-ui-scaled` (`scaleAttrs`); `scale.css` applies `zoom: var(--ui-scale)`, `--vh`/`--vw` divided by the scale
   and `container-type: inline-size`.
2. **DPI is CSS pixels.** No `devicePixelRatio` term in any base: a CSS pixel already carries the display's ratio
   (odinlite; ADR 0023 Decision 1 says the same for Classic). A layer may snap its scale so one unit covers whole device
   pixels (`snapScale`); the Classic layer does not, so its fill stays exact.
3. **Non-Classic UI uses base 1 and respects native zoom.** The Modern HUD, menus and other shell UI are sized in CSS
   pixels times the multiplier; Ctrl/Cmd + and - are browser zoom, never intercepted, and grow them, as in odinlite.
   This replaces `hud-scale.ts`'s fit to 1280x720 when T-413 wires the HUD (that fit cancels zoom, Context).
4. **The Classic HUD keeps ADR 0023's fit as its base.** `base = frameFit(stage).scale` (box / 800). The scale layer
   fills the 4:3 box, so at multiplier 1 it is exactly the 800x600 authored frame in layer units and every control
   anchored at any site lands where ADR 0023's scaled frame puts it (`model.test.ts`, "an authored control anchored at
   any site lands where the scaled frame puts it"); a larger multiplier gives the layer fewer units, so controls grow
   on screen and stay at their anchor sites instead of leaving the box. The zoom keys in Classic: **B** (orchestrator decision 2026-11-19, T-414, owner may reverse; T-403 "Questions"; built
   in T-413):
   - **B (recommended):** while the Classic match HUD is up, the page takes the zoom chords (Ctrl or Cmd with plus,
     minus, 0; Ctrl with the wheel or a pinch) and steps the multiplier (`createUiScale({ zoomKeys })`,
     `zoomStepOfKey`, `zoomStepOfWheel`). ADR 0023 holds exactly at multiplier 1, and the keys scale the HUD as the
     owner asked. Browser zoom from the menu still reaches the page and changes nothing in Classic.
   - **A:** native zoom is left alone in Classic too; the Classic HUD stays at its fitted size until the settings
     control exists. Owner's T-403 key rule unmet in Classic.
   - **C:** Classic uses base 1 like everything else; ADR 0023's N% rule is withdrawn.
5. **One seam for every reader.** Anchoring needs no scale (it resolves in the layer's units); dragging and window
   clamps read `readUiScale(layer)` (rendered width over layout width), typed `UiScaleSource`; persistence bounds
   offsets with `maxOffsetFor(stage, scale)`. The canvas HUD (radar, wind compass, player plates) reads the same
   `readUiScale(layer)` on the HUD's scale layer, or the binding's `scale()`, and multiplies by its own pixel ratio
   (`devicePixelsPerUnit(scale, dpr)`) to draw at the DOM's size. _Wired by T-420 (2026-11-20):_ the canvas HUD takes the
   same scale from the bus's `settings.userScale` times the Classic box fit, with the layer's clamp
   (`scenes/match/hud/ui-zoom.ts`), read on a change, never per frame.
6. **No layout shift on first paint.** The layer renders without `data-ui-scaled`, which `scale.css` keeps
   `visibility: hidden`; the binding measures the stage in `onSettled` (in the document, before the browser paints)
   and keeps it current with a `ResizeObserver` (its callbacks run after layout and before paint), the window's
   `resize`, a re-armed `(resolution: <dpr>dppx)` query and the visual viewport's `resize`. Scale changes are not
   animated.

## Why

- **Fit everything to the viewport (today's `hud-scale.ts`) lost:** it cancels browser zoom, which is the owner's way
  to scale the UI until the setting exists, and it overrides the OS display scale the player chose.
- **Detect the browser zoom level and multiply it into a fitted base lost:** no standard API; the heuristics are
  engine-specific and break with side panels and devtools, so the Classic HUD's size would depend on the browser.
- **`transform: scale` (ADR 0023's mechanism) for the new layer lost:** the element keeps its unscaled layout box,
  so anchoring, hit-testing and container queries see the wrong size (odinlite scaling.md section 13). `zoom` scales
  during layout. At multiplier 1 the two draw the same frame.
- **Root `font-size` scaling lost:** document-wide, blind to `px`, and it overrides the user's font preference
  (odinlite scaling.md sections 10 and 13).
- **For Decision 4, B over A and C:** B is the only option that keeps both owner statements (ADR 0023's N% at the
  default, keys that scale the HUD). Its cost is that the game page takes the zoom keys from the browser while the
  Classic HUD is up; A keeps native zoom but leaves the keys inert in Classic; C keeps native zoom and drops ADR 0023.
  Whether Safari lets a page cancel Cmd + and - is `HYPOTHESIS` (T-412 checks it in a browser).

## Consequences

- `@botzin/ui-behaviours/scale` holds the model; T-413 wires the Classic and Modern HUD layers, retires
  `hud-scale.ts`'s fit and `frameStyle`'s transform, and updates `docs/specs/game/shell.md` "HUD scale".
- Canvas HUD code reads one function (`readUiScale`) and one variable (`--ui-scale`); it is not changed here.
- Every DOM length inside a scale layer derives from units, `rem` or the compensated `--vw`/`--vh`; raw viewport
  units and media queries inside a layer are bugs.
- Under B, the multiplier set with the keys is the same value the future setting will show; the app persists it.
