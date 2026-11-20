# UI components, containers and HUD

> **Status:** Built (T-414). The rules a review rejects on for the shell's DOM UI: `packages/ui`,
> `packages/ui-behaviours`, `packages/design-system`, `packages/i18n`, `packages/ui-testing`, the containers in
> `apps/game/src/shell/match-hud/` and the stories in `apps/storybook`.

Each rule names its reason and the page that owns the detail. This page does not repeat the specs: read the linked
section before you write the code. Solid 2 itself (signals, effects, ownership, SSR) is
[`solidjs.md`](solidjs.md); TypeScript is [`typescript.md`](typescript.md). The owner's brief behind every rule is
in T-403 ("Owner brief", "Questions").

## Where the code goes

- **A pure, presentational component lives in `packages/ui`; the container that feeds it lives in the app.** The
  component takes props and returns markup, so it renders the same from a literal in a story, a test or the game. The
  container (`apps/game/src/shell/match-hud/<Name>Container.tsx`) reads the shell bus, applies the original's
  client-side rules (`hud-rules.ts`) and passes props down; one container may compose several components. A component
  that imports the bus, the store or anything under `apps/` is rejected.
  Owner: [`specs/ui/hud.md#containers`](../specs/ui/hud.md#containers), [`specs/ui/components.md`](../specs/ui/components.md).
- **Local state is allowed inside a pure component** when it controls itself or its children. Complex app state uses
  the reducer-like pattern (the chat store, `hud/chat-store.ts`); everything else is a signal.
- **Packages are consumed as source.** `packages/ui`, `ui-behaviours`, `design-system`, `i18n` and `ui-testing` have
  no `dist` and no `build`; the app's Vite, Solid plugin and Tailwind compile them. Never import a built file of a
  workspace package. Owner: [`architecture/workspaces.md`](../architecture/workspaces.md),
  [`specs/ui/components.md#layout-of-the-package`](../specs/ui/components.md#layout-of-the-package).
- **Tree-shakeable entries.** One named-export entry per block or behaviour in `exports`, `sideEffects: ["*.css"]`,
  no barrel that pulls every component in. Reason: the game page loads only the elements it mounts.

## Data, events and motion

- **The UI is data-driven, deterministic and pure; animation interpolates between known states and never
  extrapolates** ([INV-UI-001](../invariants/ui.md)). A leaf may keep its own clock or counter because nothing reads
  it back. A tween that overshoots its end state, or a value guessed past the last event, is a FAIL.
- **The sim never updates an element per frame.** The sim glue (`scenes/match/hud-events.ts`) emits a HUD event
  (`<subject>/<happening>`, for example `power/charge-start`) only on a change the HUD cannot follow alone; rarely
  changing values stay bus state read through `createBusSignal`. An element that re-renders on every tick, or a new
  per-tick subscription to `bus.live`, is rejected. Reason: per-tick UI work was the HUD's allocation and re-render
  cost (T-331). Owner: [ADR 0040](../adr/0040-hud-events-between-sim-glue-and-ui.md),
  [`specs/ui/hud.md#events`](../specs/ui/hud.md#events).
- **Tweens run on anime.js through `@botzin/ui/motion`, with the original's timing and easing.** Linear where the
  original is linear, the state swap (`--game-duration-state` 0 ms) where it swaps; the owner's `--ease-pui-*` table
  for anything the original does not define. Never a hand-rolled `requestAnimationFrame` loop or a CSS transition
  that guesses a duration. Owner: [`specs/ui/components.md#animation`](../specs/ui/components.md#animation),
  [`specs/ui/hud.md#motion-values`](../specs/ui/hud.md#motion-values).
- **Animate compositor properties only.** `translate`, `scale`, `opacity`, or a custom property that a `translate`
  reads (the gauge fill). Animating `width`, `left`, `top` or `height` forces layout every frame and is rejected.
- **Every listener and tween is disposed.** Subscribe with `onBusEvent` (removed with the owner), make tweens with
  `createTweens()` (cancelled with the owner), return a cleanup from `onSettled`. The test preload fails a test that
  leaves a tween running ([`specs/ui/testing.md#the-shared-setup`](../specs/ui/testing.md#the-shared-setup)).

## Look: tokens, no bitmaps, variants

- **Style only through the three-tier `game` tokens.** Synthetic (`--game-<component>-*`), then semantic, then
  primitive; no recipe reads a primitive and no component hard-codes a colour, size or font. No brand layer.
  Owner: [ADR 0036](../adr/0036-game-design-tokens.md), [`specs/ui/design-system.md`](../specs/ui/design-system.md).
- **CSS variables carry unknowns and variable values** (a gauge position, a user team colour through
  `--game-override-*`), so a value changes without a re-render and the server's HTML already holds it.
- **No bitmaps for surfaces, frames or labels, and no text baked into an image.** Build each surface from DOM and CSS
  to look like the original, mapped per component; the original's bitmaps are evidence to measure from. Pictorial art
  (icons, weapon pictures) comes from the per-context atlases through `AtlasesContext` and `AtlasIcon`.
  Owner: [`specs/ui/design-system.md#icon-atlases`](../specs/ui/design-system.md#icon-atlases), T-403 "Questions".
  One exception, development only: HUD **digits** whose control names a cached font (`glyphs` in the manifest) are
  drawn from the original's bitmap font through `GlyphText`, with the string kept as text; labels and localized
  strings never are, and a build or a committed story draws them vector
  ([`specs/ui/components.md#glyph-text`](../specs/ui/components.md#glyph-text), ADR 0036 note, T-422).
- **`preset` and `theme` variants.** Most components take `preset` (`classic` built, `modern` accepted and drawn as
  Classic until it exists) and every component takes `theme` (`original`). The Classic look is the recipe's base; a
  preset entry holds only what differs. A JavaScript test of the attribute instead of the `game-preset-*:` variant is
  rejected. Owner: [`specs/ui/components.md#variants-preset-and-theme`](../specs/ui/components.md#variants-preset-and-theme).

## Building a component

- **ui-sdk first.** Use the `@ui-sdk/solid` part where ui-sdk has the primitive (button, separator, meter), styled
  from its `data-slot` and state attributes; build a missing interaction from `@ui-sdk/core` behaviours. Read the
  `ui-sdk` skill and `node_modules/@ui-sdk/solid/docs/llms.txt` first (`AGENTS.md`, "ui-sdk references").
- **Otherwise `cva@beta` with tailwind-merge**, through the one configuration in `src/lib/cva.ts` (cva's own `cx`,
  merged by `mergeGameClasses`). A second cva or tailwind-merge setup is rejected: tailwind-merge alone drops one of
  two `game-` utilities it cannot tell apart. Owner:
  [`specs/ui/components.md#class-names-cva-and-tailwind-merge`](../specs/ui/components.md#class-names-cva-and-tailwind-merge).
- **Uncontrolled over controlled.** `defaultValue` plus `onValueChange`, attributes, CSS classes and Tailwind
  utilities before JavaScript state, unless the feature needs control or the code is cleaner with it.
- **Server-renderable, client code only at the leaf, no layout shift.** A component renders on Solid's server build
  with no browser API; a browser-bound value starts from the server's placeholder and is read in `onSettled`; only the
  leaf that needs the browser may be `clientOnly`. The first paint is final: sizes and positions are in the HTML.
  Owner: [`specs/ui/components.md#server-rendering-and-the-client-leaf-rule`](../specs/ui/components.md#server-rendering-and-the-client-leaf-rule),
  [`specs/ui/testing.md#server-rendering`](../specs/ui/testing.md#server-rendering). (The game page still mounts the
  shell in the browser until `@astrojs/solid-js` 8, [ADR 0034](../adr/0034-solid-2-through-vite.md) Decision 7.)
- **Anchoring, dragging, windowing and scaling come from `@botzin/ui-behaviours`.** Place an element with a placement
  on the anchor layer, size it in layer units inside a scale layer; never raw `vw`/`vh`, `devicePixelRatio` or a media
  query inside a scale layer. The in-match HUD is anchored; other UI need not be. Owner:
  [`specs/ui/behaviours.md`](../specs/ui/behaviours.md), [ADR 0035](../adr/0035-ui-scale-dpi-zoom-and-the-classic-frame.md).
- **Every visible string is a message of `packages/i18n`, in both locales.** Add the key to `en.json` and
  `pt-BR.json` (the English wording until the owner supplies Portuguese) and to `UiMessageInputs`; a component
  resolves it with `resolveText`, never an English literal. Owner: [`specs/game/i18n.md`](../specs/game/i18n.md),
  [`specs/ui/components.md#text-and-localization`](../specs/ui/components.md#text-and-localization).
- **Latest browsers only:** current Chrome and Chromium browsers, Edge, Firefox and Safari (T-403). Use modern CSS
  (`zoom`, `text-box`, layers, container queries) without polyfills; where one engine lacks a feature, the component
  degrades to a stated fallback (for example `Text trim` keeps the line box where `text-box` is missing).

## Tests and stories

- **Every component ships with a story, a test and cases.** `<Name>.test.tsx` and `<Name>.cases.tsx` beside
  `<Name>.tsx`, and a story at the mirrored path in `apps/storybook`, titled `<Group>/<Component>`; the coverage tests
  of both workspaces fail without them. Owner: [`specs/ui/testing.md`](../specs/ui/testing.md),
  [`specs/ui/storybook.md`](../specs/ui/storybook.md).
- **Tests drive tween time; nothing waits on a wall clock.** Use `advanceTweens`/`settleTweens` and read the start,
  middle and end of a tween. Find elements by role and accessible name.
- **Run UI tests through the workspace `test` script**, `pnpm --filter @botzin/<workspace> test [file]`. The script
  runs the pinned Bun (the root `bun` devDependency); a bare global `bun test` may run an older Bun that passes where
  the script fails (T-412). Orchestrator decision, owner may reverse (T-403 "Questions").
- **Story snapshots and parity runs use the agent-browser runner** (`pnpm --filter @botzin/storybook snapshots`,
  `snapshots:parity`), never Playwright or a cloud service (INV-PLATFORM-006). Baselines stay under `work/storybook/`;
  re-blessing one needs the owner. Owner: [`specs/ui/storybook.md#visual-snapshots`](../specs/ui/storybook.md#visual-snapshots).

## What stays in the canvas

The radar, the wind compass and the player plates (world labels) are drawn by the renderer in the three.js canvas,
not by `packages/ui`: they move every frame with the camera. They follow [`threejs.md`](threejs.md) and the canvas
allocation rule (`AGENTS.md`, "three.js references"). They size themselves from the 4:3 Classic box
(`classicBox(...).scale`, ADR 0023) times the canvas HUD's zoom, so they follow the DOM HUD's UI multiplier
([ADR 0035](../adr/0035-ui-scale-dpi-zoom-and-the-classic-frame.md) Decision 5, T-420). The one seam is
`scenes/match/hud/ui-zoom.ts`: it reads the bus's `settings.userScale` through a subscription (never per frame) and
works out `classicZoom` (the DOM layer's clamped `uiScale` over the box fit) again only when the multiplier or the
stage changes; `scenes/match/hud.ts` hands the zoom to the radar, the wind compass and the plates through their
`setZoom` on a change. The radar and the wind compass keep their corner of the box (`zoomedRect`, top-right and
bottom-right) as the DOM elements anchored there do; a plate grows about its projected point. The Solid UI is outside
the allocation gate, but a review still rejects per-frame work there.

## Review checklist

- [ ] Pure component in `packages/ui`, container in the app; no bus or app import in the package
- [ ] No per-tick update from the sim; HUD events per ADR 0040; tweens only between two known states (INV-UI-001)
- [ ] anime.js through `@botzin/ui/motion`, the original's timing and easing; compositor properties only
- [ ] Tokens only, no primitive in a recipe; no bitmap surface or baked text; icons from an atlas
- [ ] `preset` and `theme` accepted; ui-sdk part or the shared cva configuration
- [ ] Uncontrolled where possible; server-renders with no browser API; no layout shift
- [ ] Placed and scaled through `@botzin/ui-behaviours`
- [ ] Every string a message in both locales
- [ ] Every listener and tween disposed
- [ ] Story, test and cases present; tests run through the workspace `test` script
