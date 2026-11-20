# T-408: `packages/ui-behaviours`, part 2: DPI-aware scaling and zoom-aware UI

- **Goal:** G1
- **Agent:** re-architect (Opus), phase worker of T-403
- **Oracle:** `bun test` in `packages/ui-behaviours` (the colocated tests of the scale maths) passes, and the
  workspace's `lint` and `typecheck` pass. No browser runs (T-403: validation deferred to T-412 and T-415).
- **Attempts:** 1/3
- **Depends on:** T-407

## Objective

A `./scale` behaviour in `@botzin/ui-behaviours`: the UI scale derived from the stage, the pixel ratio and a user
multiplier, published as CSS variables and data attributes, read by anchoring, dragging and windows through one seam
and by the canvas HUD through one named function, with an ADR that states how it composes with ADR 0023's Classic
4:3 frame.

## Done when

- [x] The odinlite scaling rules are recorded below
- [x] `src/scale/` (framework-free) and `src/solid/create-ui-scale.ts` (binding) exist, with a `./scale` and a
      `./scale.css` entry point; listeners (resize, `matchMedia` resolution, `visualViewport`) are removed on cleanup
- [x] `./anchor`, `./drag` and `./window` read the scale through one seam (`readUiScale`, the `UiScaleSource` type)
- [x] Colocated `bun test` files pin DPR steps, zoom changes, the user multiplier, clamps, snapping and the
      composition with the 4:3 frame, and pass
- [x] `lint` and `typecheck` of the workspace pass; doc-links check passes
- [x] A Proposed ADR states how the Classic 4:3 rule and the DPI, zoom and user scale compose

Write paths: `packages/ui-behaviours/`, `docs/specs/ui/`, `docs/adr/` (new ADR and index row; ADR 0023 gets only a
pointer), `docs/glossary.md`, `pnpm-lock.yaml`, this file. Not touched: `apps/game` (T-413 wires the HUD),
`packages/i18n`, `docs/best-practices`, the renderer, the sim.

## Notes / evidence

### odinlite's scaling, as read (2026-11-19)

Read from `../odinlite-game`: `docs/specs/game/ui/scaling.md` (sections 1 to 13), `windows-and-anchors.md` ("Behaviour
under HUD scale"), `packages/react-game/src/hudLayout/{hudScale.ts, measure.ts, layout.ts, layoutStorage.ts}`,
`packages/react-game/src/Hud/index.tsx` (root style, `readInitialLayout`) and `hudLayout/hotkeys.ts`.

- **How the scale is derived.** Not derived at all: `hudScale` is a user setting, default 1, stepped 0.25 inside
  1 to 2.5 (`clampHudScale`: non-finite becomes 1, rounded to the step, clamped). No term from `devicePixelRatio` or
  the viewport size: "a derived default the player disagrees with is one they cannot escape while the setting has no
  UI" (scaling.md section 10). No base design size.
- **DPI.** Left to the browser: a CSS pixel already carries the display's pixel ratio, so a HUD authored in `rem` and
  a 2px unit (`--ro-unit: 0.125rem`) has the same physical size on every display. `devicePixelRatio` is read only for
  canvases, and never for a canvas inside the scaled subtree (it excludes CSS `zoom`; use
  `devicePixelContentBoxSize`).
- **Browser zoom (Ctrl/Cmd + and -).** Respected, never intercepted: the hotkey resolver ignores every chord with
  Ctrl or Meta (`hotkeys.ts:139`). Browser zoom shrinks the CSS viewport and raises `devicePixelRatio`, so a HUD sized
  in CSS pixels grows with it, persisted per origin by the browser. Document pages get no scale control at all.
- **How the scale reaches the DOM.** `--ui-scale` on the HUD root (inline style) and `zoom: var(--ui-scale, 1)` there;
  `--vh: calc(1dvh / var(--ui-scale))` and `--vw` replace raw viewport units inside the subtree (raw ones banned);
  `container-type: inline-size` on the root, container queries instead of media queries. No `transform: scale()` (it
  keeps the unscaled layout box), no root `font-size` scaling, `html { font-size: 100% }` kept.
- **Pixel snapping.** Not done; suggested only if fractional steps look soft at 1x: snap the effective scale so that
  `unit x scale x devicePixelRatio` is a whole number (scaling.md "Fractional-scale pixel alignment").
- **How anchoring, dragging and clamping read it.** Anchoring needs nothing: `anchor()` and percentages resolve during
  layout inside the zoomed subtree. Dragging divides pointer deltas and measured rects by the accumulated zoom,
  `root.getBoundingClientRect().width / root.offsetWidth` (`measure.ts`), so no code threads `--ui-scale` through;
  thresholds are in scaled units. Clamps work in root-local units (`rootSize = rect / zoom`); the hydration bound is
  `maxOffset = max(innerWidth, innerHeight)`.
- **Persisted.** `hudScale` in the per-account layout document, under the layout's schema version, clamped on
  hydration. The renderer never reads it.
- **Change events.** None: the scale changes only on a settings step; a browser zoom needs no handler because CSS
  pixels already moved. Scale changes are not animated (animating `zoom` relays out the HUD every frame).

### Today's rule in the port

`apps/game/src/shell/hud-scale.ts` (`docs/specs/game/shell.md` "HUD scale"): `zoom = clamp(round(min(w / 1280,
h / 720) x user / 0.25) x 0.25, 0.5, 3)` from the stage's CSS size, user multiplier 0.5 to 2 by 0.25 (A- and A+
buttons). The Classic HUD (ADR 0023, `apps/game/src/shell/hud/classic-layout.ts`) lays out the authored 800x600
frame and scales it by `box / 800`, box = the largest centred 4:3 rectangle of the stage, with `transform: scale`.
`viewport.ts` already watches resize and a re-armed `(resolution: <dpr>dppx)` query.

### The conflict with ADR 0023 (NEEDS OWNER)

Both of today's rules fit the HUD to the stage measured in CSS pixels. Browser zoom by `z` divides the stage's CSS
size by `z` and multiplies `devicePixelRatio` by `z`, so a fitted scale falls by `z` and the HUD's size in device pixels
does not change: **Ctrl/Cmd + and - do nothing to a fitted HUD** (pinned by `scale/model.test.ts`, "a fitted base
cancels browser zoom"). The owner's T-403 rule ("for now they press Ctrl+/Cmd+ to scale up/down, like
`../odinlite-game`") needs a term that follows zoom; ADR 0023's owner answer (text that covers N% of the screen height
in the original covers N% in the port) needs the fitted Classic scale. The web platform exposes no zoom level apart
from `devicePixelRatio`, which mixes zoom with the OS display scale, so the port cannot keep "N% of the screen at
100% zoom" and also let native zoom grow the HUD. The options are in ADR 0035; the package is built neutral (the base
scale is an input), so either answer is wiring in T-413, not a rewrite here.

## Questions

- 2026-11-19, re-architect, **for the owner** (ADR 0035): in the Classic match HUD, may the game page take the zoom
  keys (Ctrl or Cmd with plus, minus or 0, and Ctrl with the wheel) and turn them into the UI-scale multiplier instead
  of browser zoom (option B, recommended: the Classic HUD fills the 4:3 box exactly at multiplier 1, as ADR 0023 says,
  and the keys grow and shrink it)? Or should native browser zoom stay untouched there, leaving the Classic HUD at its
  fitted size until the settings control exists (option A), or should odinlite's CSS-pixel size replace ADR 0023's fit
  (option C)?
- **Orchestrator decision, 2026-11-19 (T-414; owner may reverse):** option B (T-403 "Questions", ADR 0035).

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-19, re-architect (Opus)

- **Tried:** read odinlite's `scaling.md`, `hudScale.ts`, `measure.ts`, `Hud/index.tsx` and `hotkeys.ts`; ADR 0023,
  `apps/game/src/shell/hud-scale.ts`, `hud/classic-layout.ts` and `viewport.ts`. Built `src/scale/` (`uiScale`,
  `clampUserScale`, `stepUserScale`, `snapScale`, `devicePixelsPerUnit`, `accumulatedScale`, `frameFit`,
  `classicFrame`, `layerUnits`, `zoomStepOfKey`, `zoomStepOfWheel`, `scaleAttrs`, `watchStage`, `measureStage`,
  `readUiScale`, `UiScaleSource`), `src/scale.css`, `./scale` and `./scale.css` exports, `src/solid/create-ui-scale.ts`;
  moved `accumulatedScale` into `scale/` and replaced `measureScale` with `readUiScale` as the one seam
  (`createWindowDrag`'s `scale` is a `UiScaleSource`); added `maxOffsetFor` to `window/persist.ts`. Wrote ADR 0035
  (Proposed; index row; a "See also" line on ADR 0023, its decision untouched), extended
  `docs/specs/ui/behaviours.md` ("Scaling" and its seven subsections, the binding, layout, tests, Covers), three
  glossary terms. `docs/best-practices/solidjs.md` appeared mid-attempt and was read and followed: `createUiScale`
  sets up and tears down in `onSettled`; `createWindowLayout` now returns named transitions instead of `dispatch`
  ("A reducer, the Solid way"); signal writes only from `onSettled` callbacks and handlers.
- **Oracle:** `bun test`, `pnpm lint`, `pnpm typecheck` in `packages/ui-behaviours`; `pnpm --filter @botzin/doc-links
start check`; `pnpm lint:root` → PASS
- **Output:** `142 pass 0 fail, 429 expect() calls, 6 files`; `No problems in 39 files`; `tsc --noEmit` exit 0;
  `PASS doc-links check: 4191 citations in 907 files, 160 Covers entries, 0 broken`; root `No problems in 816 files`.
- **Learned:** every fitted scale cancels browser zoom exactly, so ADR 0023's Classic rule and "Ctrl/Cmd + scales the
  UI like odinlite" cannot both hold by native zoom alone (Questions; ADR 0035 Decision 4). Code may not cite a doc
  outside the repository by path (`docs/specs/game/ui/scaling.md` of odinlite broke doc-links; reworded).
- **Next:** the owner answers ADR 0035 Decision 4 (A, B or C); then an independent review accepts ADR 0035; T-412
  tests `watchStage`, `createUiScale` and whether Safari lets a page cancel Cmd + and -; T-413 wires the layers and
  retires `hud-scale.ts`'s fit and `frameStyle`'s transform.

### Closed (orchestrator follow-up pass, 2026-11-20)

- oracle PASS (tests, typecheck, lint, doc-links; attempt log above); ADR 0035 Decision 5's canvas reading is T-420; milestone validation PASS WITH FOLLOW-UPS (Opus re-architect, `work/t-415/validator.md`; run records `work/runs/be417bd-c2481ae1ca1d70db/` and `work/runs/0b0104a-10f7c9561ec2768b/`).
