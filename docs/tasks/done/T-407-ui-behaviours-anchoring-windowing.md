# T-407: `packages/ui-behaviours`, part 1: anchoring and dragging/windowing

- **Goal:** G1
- **Agent:** re-architect (Opus), phase worker of T-403
- **Oracle:** `bun test` in `packages/ui-behaviours` (the colocated tests of the pure maths) passes, and the
  workspace's `lint` and `typecheck` pass. No browser runs (T-403: validation deferred to T-412 and T-415).
- **Attempts:** 1/3
- **Depends on:** T-406

## Objective

A source-only, tree-shakeable `@botzin/ui-behaviours` package that copies `../odinlite-game`'s anchoring and
dragging/windowing behaviours, built the way vercel-labs/ui builds its shareable behaviours (framework-neutral core,
thin Solid 2 binding, output through data attributes and CSS custom properties), with room left for T-408's DPI and
zoom scaling.

## Done when

- [x] `docs/specs/ui/behaviours.md` records what "the same way as vercel-labs/ui" means (file layout, function
      shapes, how state reaches the DOM) and has a `## Covers` section; `docs/specs/index.md` lists the `ui/` area
- [x] `packages/ui-behaviours` exists with per-behaviour entry points (`./anchor`, `./drag`, `./window`, `./solid`,
      `./anchor.css`), `sideEffects` limited to the CSS file, no `dist` and no build step
- [x] Colocated `bun test` files pin anchor resolution for every anchor site, clamping, drag deltas and z-order, and
      pass
- [x] `lint` and `typecheck` of the workspace pass
- [x] `pnpm --filter @botzin/doc-links start check` passes

Write paths: `packages/ui-behaviours/` (new), `pnpm-lock.yaml`, `docs/specs/ui/` (new), `docs/specs/index.md`,
`docs/glossary.md`, this file. Not touched: `apps/game` (T-413 wires the HUD), `packages/i18n`, the renderer, the sim.

## Notes / evidence

### odinlite's behaviours, as read (2026-11-19)

Read from `../odinlite-game`: `docs/specs/game/ui/windows-and-anchors.md` (sections 1 to 12),
`packages/react-game/src/hudLayout/` (`layout.ts`, `geometry.ts`, `resolveAnchor.ts`, `windowPairings.ts`,
`placementStyle.ts`, `anchorTree.ts`, `reifyChildren.ts`, `layoutReducer.ts`, `layoutStorage.ts`, `windowKeyboard.ts`,
`measure.ts`, `hudScale.ts`, `windowTypes.ts`) and `packages/react-game/src/HudWindow/` (`index.tsx`,
`PureHudWindow.tsx`).

- **Anchor points.** Nine sites per box (`top-left`, `top`, `top-right`, `left`, `center`, `right`, `bottom-left`,
  `bottom`, `bottom-right`), each a pair of fractions of the box (`anchorSiteFractions`, 0, 0.5 or 1 per axis). Every
  piece of anchor arithmetic and the emitted CSS derive from that one table.
- **Placement model.** A placement is `(target, targetSite, selfSite, offset)`: which box it is measured against (the
  root, called `viewport`, or another window by id), which site of that box, which site of the window lands on it,
  and an integral residual offset in scaled units. Positions are never persisted as `(x, y)`: a window anchored
  bottom-right stays bottom-right through a viewport resize, fullscreen or a scale change.
- **Anchoring to the window.** The root is the containing block; its sites are plain percentages
  (`calc(<p>% +/- <offset>px)`), both insets of each axis emitted from the same site, which collapses the
  containing block to one point; `justify-self` (physical `left`/`center`/`right`, so RTL does not mirror) and
  `align-self` (`start`/`center`/`end`) choose which site of the window lands on it; the window is `max-content`
  sized.
- **Anchoring to other elements.** Native CSS anchor positioning: the target carries `anchor-name: --<id>`; the
  dependent's insets are `calc(anchor(--<id> <side>, <fallback>) +/- <offset>px)`. DOM order must follow the anchor
  tree (an anchor precedes what it anchors): open ids sorted, then topologically corrected; never reordered by focus.
  Twelve window-to-window pairings, one table (`windowPairings`): four corner overlays plus both alignments of the
  four side docks (`above`, `below`, `left`, `right`, each `start`/`end`). The root offers its nine corresponding
  sites. No `@position-try` for user placement.
- **Anchor resolution.** Not a snap radius: the best anchor is the candidate pairing that leaves the smallest
  residual. Another window is a candidate only inside a 15-unit halo of its box (edge-to-edge gap, 0 when
  overlapping); the root is never gated. Snap (zero the residual) only under 12 units, suppressed while Alt is held.
  Hysteresis: the incumbent pairing keeps the placement unless the best beats it by 20% (`incumbentAdvantage` 0.8),
  and a challenger must win 3 consecutive moves before the preview changes. Candidates exclude the dragged window's
  descendants (cycle prevention); the reducer re-checks acyclicity on every commit.
- **Edge clamping.** Anchoring makes routine clamping unnecessary. Two clamps remain: a hydrated offset is bounded
  by `maxOffset`; a reified placement (a child whose parent closes, measured nowhere) keeps its top-left inside the
  root minus a 24-unit reachable strip.
- **Resize handling.** Viewport resize needs no code (the placement is relative). A window's own height change
  (collapse) re-expresses the placement from its top site (`getTopAnchoredPlacement`, idempotent) so the title bar
  does not move. When a window closes, its direct children are rewritten as root-anchored placements at their
  measured spot (`reifyClosingChildren`). The resize grip exists but no window exposes it.
- **Z-order and focus.** `stack` is the open ids, bottom to top; focus moves an id to the top; `z-index` comes from
  the stack index. Focusing never reorders the DOM (that would discard the pointer capture of the drag that raised
  it). A locked window still takes focus.
- **Drag handles.** The title bar (`[role="heading"]` inside the frame) is the handle; presses on `a, button, input,
select, textarea` inside it are left to those controls. A locked window starts no gesture and shows no grab cursor.
- **Pointer capture.** Taken on `pointerdown`, but the gesture listens on the document (`pointermove`, `pointerup`,
  `pointercancel`) for its whole life and does not treat lost capture as the end. One gesture at a time per window;
  a second press ends the first. Listeners are removed on end and on unmount.
- **Live drag output.** During a drag nothing goes through React: the pointer delta (divided by the root's
  accumulated zoom) is written to `--hud-window-drag-x/y` on the frame and added to the insets; the winning target
  gets `data-hud-anchor-preview`; the frame gets `data-hud-dragging`. The placement is committed once, on
  `pointerup`.
- **Keyboard.** The frame is focusable; Arrow nudges the residual by 1 unit, Shift+Arrow by 10; Alt+Arrow steps
  through the placement list; presses whose target is a control inside the window are ignored; a locked window
  declines.
- **Persistence.** One document per account in `localStorage`, versioned, parsed from `unknown` with Zod and
  degraded per window (a bad entry falls back to its default placement; dangling or cyclic anchors are dropped);
  offsets bounded by `maxOffset`; `locked` read with a per-field fallback.
- **Scaling.** All geometry is in the scaled root's own units. The only crossing is at the pointer boundary:
  accumulated zoom = `root.getBoundingClientRect().width / root.offsetWidth`; pointer deltas and measured rects are
  divided by it; thresholds are in scaled units. Never anchor across a zoom boundary.

### What "the same way as vercel-labs/ui" means

Read from `vercel-labs/ui` `main` (2026-11-19, `gh api`): `packages/core/package.json`,
`packages/core/src/foundation/{direct-manipulation/move.ts, direct-manipulation/index.ts, drag-and-drop/pointer.ts,
platform/anchoring.ts, kernel/primitive.ts, kernel/attrs.ts, kernel/inline-style.ts}`, `packages/solid/package.json`,
`packages/solid/src/{primitive.ts, use-primitive.tsx, gesture.ts, observe.ts}`, `examples/behaviors/react/bind-drag.tsx`.
The concrete rules are in [`docs/specs/ui/behaviours.md`](../../specs/ui/behaviours.md#the-vercel-labsui-pattern).

### Differences from odinlite, on purpose

- The live drag offset moves the element with `translate` (ui-sdk `createMove`), not by adding to the insets
  (odinlite), so a drag frame touches no layout property (owner rule: transforms for movement).
- A press becomes a drag only past a 3 px threshold (ui-sdk `dragThreshold`); odinlite commits on every
  `pointerup`, so a click on the title bar could re-anchor a window without moving it.
- Pointer moves are coalesced to one per animation frame (ui-sdk `bindDrag`); no frame callback runs while idle.
- Escape cancels a drag (ui-sdk `cancelOnEscape`).
- The handle is any element with `data-window-handle`, not `[role="heading"]`.

### Left out of this phase

- Alt+Arrow placement cycling and its placement list (`placementOptions.ts`, `placementLabels.ts`): it needs localized
  arrangement names and the announcement live region, which belong to the HUD components (T-410, T-413). The
  pairing table it reads is here.
- The resize grip: odinlite exposes it on no window, and its accessibility obligation comes with the first window that
  does.
- The `localStorage` read and write and the account key: storage is the app's I/O (the container in T-413); the
  package parses an untrusted document only.
- Zod: the document is small and validated by hand, so the package keeps no runtime dependency.
- Scaling (`hudScale`, `clampHudScale`, `--ui-scale`, Ctrl+/Cmd+ steps): T-408.

## Questions

- 2026-11-19, re-architect: should T-410 build its window components on this package's `bindDrag`, or on
  `@ui-sdk/core`'s once that package is installed? They share a shape; this one carries odinlite's anchoring, which
  ui-sdk lacks. Recorded in the spec ("The vercel-labs/ui pattern"); no decision needed before T-410.

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-19, re-architect (Opus)

- **Tried:** read odinlite's windows-and-anchors spec, `hudLayout/` and `HudWindow/`, and vercel-labs/ui's core
  (`direct-manipulation/move.ts`, `drag-and-drop/pointer.ts`, `platform/anchoring.ts`, `kernel/primitive.ts`,
  `kernel/attrs.ts`, `kernel/inline-style.ts`, package exports) and Solid binding (`use-primitive.tsx`, `primitive.ts`)
  through `gh api`. Wrote `docs/specs/ui/behaviours.md` (+ `ui/index.md`, specs index row, three glossary terms) and
  built `packages/ui-behaviours`: `./anchor` (sites, placements, geometry, 12 pairings, `resolveAnchor`, hysteresis
  tracker, anchor tree and topological DOM order, `placementStyle`/`anchorAttrs`, clamps, `reifyChildren`), `./drag`
  (`bindDrag`, pure deltas, threshold, screen-to-layer conversion, `measureScale`), `./window` (reducer, z-order,
  keyboard nudges, persistence parse/serialize, `windowAttrs`), `./solid` (`createWindowLayout`, `createWindowDrag`)
  and `./anchor.css`. Solid pins moved to 2.0.3 by the orchestrator mid-attempt (owner approval); typecheck re-run on
  2.0.3.
- **Oracle:** `bun test` (in `packages/ui-behaviours`), `pnpm lint`, `pnpm typecheck` in the workspace,
  `pnpm --filter @botzin/doc-links start check` → PASS
- **Output:** `100 pass 0 fail, 324 expect() calls, 5 files`; `No problems in 31 files`; `tsc --noEmit` exit 0;
  `PASS doc-links check: 4155 citations in 899 files, 160 Covers entries, 0 broken`.
- **Learned:** code may not cite a task id that has no file yet (`T-408` broke doc-links; reworded). A root
  `bun lint <paths>` runs the whole Turbo lint, and `@botzin/i18n#lint` fails today on a generated, git-ignored
  Paraglide cache file (`packages/i18n/project.inlang/cache/paraglide-js/*.json`, `json/sort-keys`): not this phase's
  file; the i18n ESLint config should ignore `project.inlang/cache/`.
- **Next:** T-408 adds scaling as `src/scale/` and a `./scale` entry, feeding `createWindowDrag`'s `scale` option;
  T-412 tests `bindDrag` and the binding in a browser; T-413 wires the HUD.

### Closed (orchestrator follow-up pass, 2026-11-20)

- oracle PASS (tests, typecheck, lint, doc-links; attempt log above); `solid-js` was already an optional peer of `@botzin/ui-behaviours` (the validator's nit), left as is because the core needs no Solid; milestone validation PASS WITH FOLLOW-UPS (Opus re-architect, `work/t-415/validator.md`; run records `work/runs/be417bd-c2481ae1ca1d70db/` and `work/runs/0b0104a-10f7c9561ec2768b/`).
