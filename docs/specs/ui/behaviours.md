# UI behaviours

> **Status:** Built (T-407). `packages/ui-behaviours` (`@botzin/ui-behaviours`), checked by the colocated `bun test`
> files beside the pure modules. No component uses it yet: the HUD wires it in T-413. Scaling arrives in T-408.

Shareable behaviours for the shell's DOM UI: anchoring an element to the anchor layer (the window) or to another
element, dragging it, and windowing (stacking, focus, lock, collapse, close, persistence). The behaviours are copied
from `../odinlite-game` (`docs/specs/game/ui/windows-and-anchors.md`, `packages/react-game/src/hudLayout/`,
`packages/react-game/src/HudWindow/`) and built the way vercel-labs/ui (`@ui-sdk/core`, `@ui-sdk/solid`) builds its own
shareable behaviours. No code is copied from either. The rules as read from odinlite, and what this phase left out,
are in T-407's notes.

## The vercel-labs/ui pattern

What "the same way" means, read from vercel-labs/ui `main` on 2026-11-19 (`packages/core/src/foundation/`,
`packages/solid/src/`, `packages/core/package.json`, `examples/behaviors/react/bind-drag.tsx`):

- **A framework-neutral core, a thin binding.** ui-sdk's behaviours are plain functions in `@ui-sdk/core`
  (`bindDrag(el, event, options)` returns its cleanup; `createMove(context, options)` returns an api; `css()` and
  `openAttrs()` return attributes). `@ui-sdk/solid` only creates the instance, maps its attributes onto the element and
  disposes it with `onCleanup`. Here: `src/anchor/`, `src/drag/` and `src/window/` are the core and import no
  framework; `src/solid/` is the binding and the only code that imports `solid-js`.
- **State reaches the DOM as attributes and custom properties.** ui-sdk slots return `data-*` attributes and a `style`
  of custom properties (`--split`, `--move-x`), and components style themselves with selectors on them, which keeps
  them uncontrolled. Here: `anchorAttrs` and `windowAttrs` return `data-anchored`, `data-window`, `data-top`,
  `data-locked`, `data-collapsed` and a style of `--anchor-*` and `--window-z`; a drag writes `data-dragging` and
  `data-anchor-preview` ([Output](#output-attributes-and-custom-properties)).
- **Frequent state skips the framework.** ui-sdk keeps keys that change on every pointer move "live" and writes them
  straight to the element, so a drag renders nothing; `createMove` moves the item with `translate` and commits once on
  drop. Here: the Solid binding writes `translate`, `--drag-x` and `--drag-y` to the frame on each coalesced move and
  calls `onPlace` once, on release.
- **Function shapes.** A DOM behaviour takes the element and the triggering event and returns a cleanup
  (`bindDrag(el, down, options) => stop`); a stateful behaviour is a pure reducer or a pure `(state) => attrs`
  function; options are objects with defaults, callbacks named `on<Thing>`; accessor options (`scale?: () => number`)
  where a value can change between gestures.
- **Per-behaviour entry points, source in the workspace.** ui-sdk's workspace `exports` point at `./src/*.ts`, one
  entry per behaviour, `sideEffects: ["*.css"]`. Here likewise ([Layout](#layout-of-the-package)).

Where this differs from ui-sdk: no `definePrimitive` kernel (slots, stores, controllers). The behaviours are small and
the components that use them are Solid; a kernel would be a second component model inside the first. And no runtime
dependency on `@ui-sdk/core`: the drag and anchor maths here are odinlite's, which ui-sdk does not have (its
`anchoring.ts` places popups with `position-try` fallbacks, the very thing odinlite forbids for user placement).

## Layout of the package

```text
packages/ui-behaviours/
  package.json        exports: ./anchor ./drag ./window ./solid ./anchor.css; sideEffects ["*.css"]; no build
  src/anchor/         pure: sites, placements, geometry, pairings, resolution, hysteresis, tree, style, clamps, reify
  src/drag/           bindDrag (DOM, used from handlers only), pure deltas and screen-to-layer conversions, measure
  src/window/         pure: layout reducer, z-order, keyboard chords, persistence parsing, frame attributes
  src/solid/          the binding: createWindowLayout, createWindowDrag (peer dependency solid-js, as apps/game)
  src/anchor.css      optional stylesheet, in the `ui-behaviours` cascade layer
```

The package is source only: no `dist`, no build step; the consuming app's Vite compiles it. No module touches the DOM
at import time, so every entry is safe to import on a server. Exports are named, never default. Each folder's
`index.ts` is its entry point. T-408 adds the scaling behaviours as another folder and entry point.

## Anchoring

### Sites and placements

A box has nine sites (`anchorSites`): four corners, four edge midpoints and the centre, each a pair of fractions
(`anchorSiteFractions`, 0, 0.5 or 1 per axis). All arithmetic and the emitted CSS read that one table. A placement is
`{ target, targetSite, selfSite, offset }`: the box it is measured against (`{ kind: 'layer' }`, or
`{ kind: 'element', id }`), the site of that box, the site of the element that lands on it, and an integral residual
offset in layer units. Positions are never stored as `(x, y)`: an element anchored bottom-right stays bottom-right
through a resize, fullscreen or a scale change. `placedTopLeft` gives the top-left a placement produces, the inverse of
`residualOffset`.

### Anchoring to the layer

The anchor layer (`data-anchor-layer`, normally the HUD root that covers the window) is the containing block, so its
sites are percentages: `calc(<p>% +/- <offset>px)`. Both insets of each axis come from the same target site, which
collapses the containing block to a point; `justify-self` (physical `left`, `center`, `right`, so a right-to-left
locale does not mirror a chosen placement) and `align-self` (`start`, `center`, `end`) choose which site of the element
lands on it; the element is `max-content` sized.

### Anchoring to other elements

Native CSS anchor positioning: the target carries `anchor-name: --anchor-<id>` (`anchorNameOf`), and the dependent's
insets are `calc(anchor(--anchor-<id> <side>, <fallback>) +/- <offset>px)`. An element offers twelve arrangements
(`elementPairings`): eight side docks (`above`, `below`, `left`, `right`, each `start` or `end` aligned) and four corner
overlays. A pairing is named for where the moved element ends up. No `@position-try`: it would move a placement the
user chose.

### DOM order

An anchor must precede what it anchors. `topologicalOrder(placed, openIds)` orders open elements so it does, seeded by
the ids sorted, never by the stacking order: raising an element never moves its node, which would discard the pointer
capture of the drag that raised it.

### Cycle prevention

`isAcyclicTarget` refuses anchoring an element to itself or to one of its descendants (`descendantIdsOf`). A drag's
candidates exclude descendants; the reducer re-checks every `place`; persistence repairs a stored cycle.

### Anchor resolution

`resolveAnchor` chooses the placement that leaves the smallest residual over every candidate pairing (the layer's nine
corresponding pairs, each eligible element's twelve). Defaults (`resolveDefaults`, odinlite's): an element is a
candidate only within 15 units of its box (`rectGap`, edge to edge, 0 when overlapping), the layer always; the residual
snaps to zero at 12 units or less unless snapping is suppressed (Alt or Option); the incumbent pairing keeps the
placement unless the best leaves less than 0.8 of its residual. `stepTracker` adds the second half of the hysteresis:
after the first move, a different pairing must win 3 moves in a row before the previewed candidate changes.

### Edge clamping

Anchored placements need no clamping on resize. `keepReachable` keeps a fallback top-left inside the layer minus a
24-unit strip (`reachableStrip`) so a handle can always be grabbed; `clampOffset` bounds and rounds an untrusted
offset; `clampPoint` is the general box clamp.

### Resize and collapse

A viewport resize needs no code. Before a window's own height changes (a collapse), `topAnchoredPlacement`
re-expresses its placement from its top site so the handle stays still; it is idempotent. When an element closes,
`reifyChildren` rewrites its direct children as layer placements: a measured child keeps its spot, an unmeasured one
goes where its offset put it against the parent, kept reachable. Nothing cascades.

## Dragging

`bindDrag(el, down, options)` follows the pointer that pressed `el`: it listens on the document (`pointermove`,
`pointerup`, `pointercancel`) for the gesture's life, takes pointer capture once the press passes the threshold, and
does not treat lost capture as the end. Moves are coalesced to one per animation frame; nothing runs between gestures.
A press becomes a drag past 3 CSS pixels on either axis (`dragThreshold`, `isDrag`), so a click stays a click; a
release after a drag swallows the click it sends; Escape cancels (`cancelOnEscape`); a mouse moving with no buttons
pressed ends the gesture. It returns a cleanup that ends the gesture without `onEnd`.

`dragDelta(start, current, scale)` is the pointer movement in layer units; `movedRect` the free rectangle resolution
reads. The handle is any element with `data-window-handle` inside the frame; presses on links, buttons, fields and
`contenteditable` inside it stay with them.

## Windows

`WindowLayout` is `{ stack, windows }`: the open ids bottom to top, and every window ever placed (`WindowEntry`:
placement, `locked`, `collapsed`). `windowLayoutReducer` is pure and deterministic (INV-UI-001) and returns the same
object for a refused or empty action:

| Action     | Effect                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------- |
| `open`     | Puts the window on top; creates it from `entry` when it was never placed, else does nothing |
| `close`    | Removes it from the stack and applies the children's reified placements                     |
| `focus`    | Raises it                                                                                   |
| `place`    | Commits a placement; refused for a locked window, a missing target or a cycle               |
| `lock`     | Changes only the flag                                                                       |
| `collapse` | Toggles `collapsed` and commits the placement that keeps the handle still                   |
| `hydrate`  | Replaces the layout                                                                         |

### Z-order and focus

Stacking is `z-index` only: `zIndexOf(stack, id, base = 1)`; `raise` moves an open id to the top. A press always
focuses and raises the window, locked or not; a locked window starts no drag and its handle shows no grab cursor.

### Keyboard

The frame is focusable. Arrow nudges the residual one unit, Shift+Arrow ten (`nudgeOf`, `nudgePlacement`); only the
offset moves, so a docked window slides along its dock. Presses whose target is a control inside the frame are left
alone; a locked window declines. Alt+Arrow is unbound (odinlite's placement list is left out, T-407).

### Persistence

`serializeWindowLayout` adds `version: 1`. `parseWindowLayout(raw, { defaults, maxOffset })` treats the document as
untrusted: a wrong version or shape gives the defaults; each known window is read on its own, each flag falling back
on its own and the placement on the default's; offsets are bounded by `maxOffset`; unknown ids are dropped; the stack
keeps known ids once; a dangling or cyclic anchor is reset to the default placement (or the layer's top-left). Where
the document is stored is the app's I/O.

## Output: attributes and custom properties

| Written by                | Attribute or property                                                                                                             |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `anchorAttrs`             | `data-anchored`; `--anchor-inset-{top,right,bottom,left}`, `--anchor-justify`, `--anchor-align`; `--anchor-name` when given an id |
| `windowAttrs`             | the above with `--anchor-name`, plus `data-window="<id>"`, `data-top`, `data-locked`, `data-collapsed`, `--window-z`              |
| `createWindowDrag` (live) | `translate`, `--drag-x`, `--drag-y` and `data-dragging` on the frame; `data-anchor-preview` on the winning target                 |

`anchor.css` (optional, layer `ui-behaviours`) positions `[data-anchored]` from those properties, makes
`[data-anchor-layer]` the containing block and gives `[data-window-handle]` its cursor and `touch-action: none`. Live
movement is a `translate`: a drag frame changes no layout property; the insets change once, on commit.

## The Solid binding

`createWindowLayout(initial)` returns `[layout, dispatch]`: a Solid signal driven by the reducer.
`createWindowDrag({ id, layer, layout, onFocus, onPlace, scale? })` returns `{ onPointerDown, onKeyDown }` for the
frame. At a press on the handle it measures once (the layer's scale, the frame and the other open windows, descendants
removed), then resolves on every coalesced move, previews with the tracker and commits through `onPlace` on release;
the running gesture and its listeners end with the owner (`onCleanup`). It keeps no Solid state of its own.

## Scaling

All geometry is in the layer's own units. Screen space is crossed only at the pointer boundary: pointer deltas and
measured boxes are divided by the layer's scale, `accumulatedScale(renderedWidth, layoutWidth)`, which `measureScale`
reads as `getBoundingClientRect().width / offsetWidth` at the start of each gesture, so a CSS `zoom` on the layer works
without being passed in. Thresholds are in layer units, so snapping feels the same at every scale. Never anchor across a
zoom boundary. T-408 adds the DPI and zoom behaviours (the `scale` option is where they plug in).

## Tests

`bun test` in `packages/ui-behaviours`: `anchor/geometry.test.ts` (every site, residual round trip for every pair,
top re-expression for every site), `anchor/resolve.test.ts` (resolution at every layer site with and without snap,
docking halo, the twelve pairings, hysteresis), `anchor/tree.test.ts` (tree, DOM order, style per site, clamps,
reification), `drag/delta.test.ts` (deltas, scale, threshold, conversions), `window/layout.test.ts` (z-order, reducer,
attributes, keyboard, persistence). `bindDrag` and the Solid binding run in a browser only; T-412 adds their tests.

## Covers

- `packages/ui-behaviours/` the package: core behaviours, the Solid binding and the stylesheet
