# Game app shell

> **Status:** Built (T-057, T-059). `apps/game`, checked by `apps/game/e2e/run.ts` (the shell checks and, in dev, the
> match checks of `e2e/match.ts`) and the unit tests beside the code.

The shell of the browser game: the page that hosts it, the WebGPU canvas, the Solid HUD over the canvas, the
world-anchored labels the renderer draws, and the one store and event bus between them. The shell is TypeScript
because it is the shell (INV-STRUCTURE-005): rendering, DOM UI and I/O. Rules, simulation and snapshots arrive as
data from WebAssembly later; today a demo scene stands in for them.

The approach follows `../odinlite-game` (`docs/specs/game/ui/{index,game-shell,component-architecture,scaling,world-space-elements}.md`
and `renderer/engine-and-scenes.md`). No code is copied. Where this page differs, it says so.

## Host

Astro, as planned (`../../architecture/index.md`). The game is one page per locale, `/en/game/` and `/br/game/`, while `/` and `/[lang]/` only
sends the visitor to one of them ([localization](i18n.md#routes), T-405); the page's only content is one mount
element that the Solid shell renders into in the browser ([Solid](#solid), because WebGPU and the canvas exist only in
a browser). The page builds to static files for a CDN (INV-PLATFORM-004). The reasons to keep it are that its output
is plain static HTML plus one client script, that the repository's Prettier and ESLint already integrate with it, and
that the page boundary is where the shell wants it. No web comparison against another
host was run in T-057, so no ADR is added. No ADR changes.

Dev only, `astro.config.mjs` adds a Vite plugin (`apply: 'serve'`) that serves `world_1.ter`, its texture PNGs and
the terrain WebAssembly from `work/` under `/__dev/`, from an allow-list. Original and converted files never enter a
build ([release asset staging](../release/versions.md#static-release-staging)); the terrain code is reached only behind `import.meta.env.DEV`, so production bundles do
not contain it (checked: `dist` has no `__dev` string).

## The page URL

**Only the page reads the URL** (owner rule, 2026-11-18). Two modules beside the Astro page, in `apps/game/src/pages/`
(the leading underscore keeps them out of the routes), are the only code that touches `location` and `history`:

- `_page-params.ts` `readPageParams(location)` reads the query and the fragment **once**, when the Astro page's game island
  hydrates, and converts them to params: the page's own switches (`debug`, `inspector`, `manualClock`, and `renderer`
  for the `?renderer=webgl2` test knob, [renderer-backends.md](engine/renderer-backends.md#testing-a-backend)) and, for
  `?match`, the match's params, test knobs and debug switches included
  ([the match scene](scenes/match.md#params)). Every lobby choice keeps its own reading rule; the page holds no match
  rule beyond reading text into values.
- `_page.ts` `createPage(window)` is the page's capabilities, injected into the engine: `replace(url)` (a version
  reload), `shareRoom(credentials)` (a host's room into the fragment, INV-NET-003), `writeScene(name, query, history)`
  (the active scene into the address bar, the fragment kept byte for byte), `onHide(listener)`, `link()` (the current
  URL, fragment included, which the match keeps on the device as its rejoin link, INV-NET-003 device-local exception),
  and the query and fragment as the page read them. The lobby shows that link as its whole status line while the seat
  can still be reclaimed ([versions](../release/versions.md#opening-the-game-during-a-match)).

The page's language is read by the page too, from its route at build time ([localization](i18n.md#routes)); the
URL's path is otherwise not read.

Nothing in `engine/`, `scenes/`, `render-kit/`, `renderer/` or the packages reads `location`, parses a page URL or
calls `history`: they receive params and capabilities. The app is a static build, where an Astro page's frontmatter
cannot see the query or fragment. The page's browser entry point (`pages/_GameIsland.tsx`) reads both and passes
the parsed settings into `Game` before startup. Two debug tools are handed page values by the page and read nothing themselves: the console's
scenario command (`debug/scenario-command.ts`) gets `location`, because it navigates, and the lever registry
(`debug/levers.ts` `installLevers`) gets the query string, whose `?levers=` the match applies before its initial bakes and shader warm-up.

In development and debug builds `?skipwarmup` passes a comparison switch in the scene input and `?warmupmetrics` asks
for the warm-up measurement's log (T-371); both are absent from production builds and read only by the page's URL
parser.

## Layers

During startup the status overlay covers the stage and HUD with an opaque background. It stays up through shader warm-up until the first live match frame has been drawn. Debug panels and wind indicators stay hidden until ready. Startup failures show the reported cause and an OK button that returns to the public site root for the latest release.

```text
<main class="stage">            fixed, fills the window; measured by the viewport tracker
  <canvas>                      three.js surface (WebGPU, or WebGL 2 fallback); never scaled, never a child of the HUD
  <div class="hud">             CSS zoom + container; pointer-events none at the root
    <section class="panel">     pointer-events auto
    <div class="overlay">       status: loading, unsupported, error
  <div class="classic-hud">     the Classic overlays: lag icon, crosshair, wind speed, prints (4:3 box, bitmaps, dev)
  <div class="match-hud">       the match HUD's 4:3 box (T-413)
    <div data-ui-scale-layer>   the Classic scale layer: zoom = box / 800 x the user multiplier
      <div data-game-ui data-anchor-layer>   GameRoot: the eleven `@botzin/ui` elements, each anchored at its site
```

The canvas is a sibling of the HUD. The Solid HUD never draws into it, and the renderer never draws a control. World-anchored
things (labels, later bars and damage numbers) belong to the renderer and are drawn into the canvas.

## One bus

`src/shell/game-bus.ts` is the single channel between the Solid HUD and the renderer (INV-DATA-001). It is created once per
mount in the composition root `Game.tsx`, never at module level, so two shells never share state.

| Part     | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| State    | Plain data (`GameState`). Replaced, never mutated. Anything derivable (the HUD scale) is a selector, not a field.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Actions  | `dispatch(action)` runs a pure, exhaustive reducer. The HUD writes settings (`hud/toggle-labels`, `hud/toggle-paused`, `hud/step-scale`). The viewport tracker writes `viewport/set`. The engine writes `renderer/loading`, `renderer/ready`, `renderer/failed`, and `assets/progress` (the loading scene's blocking-lane bytes; state `loading` holds the share, 0 to 1, which only moves forward, T-364).                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Events   | `emit(event)` / `onEvent` for one-shots: `scene/reset` (HUD to renderer), `object/lap` (renderer to HUD), and the HUD events the sim glue derives (`power/charge-start`, `power/charge-end`, `clock/set`, `weapon/name-shown`, `motd/broadcast`, `aim/set`; [ADR 0040](../../adr/0040-hud-events-between-sim-glue-and-ui.md), [`../ui/hud.md`](../ui/hud.md#events)), `match/rank-key` (scene to menu: a ranked seat's per-match key, commitment and match id to register with the room directory before tick 0, [`../networking/classic-directory.md`](../networking/classic-directory.md#ranked-key-registration)), and `match/report` (scene to menu: a ranked match's replay and claim at its confirmed verdict, [`../networking/match-report.md`](../networking/match-report.md#the-finish-request)). A sender may reuse an event object; listeners copy. |
| Solid    | `createBusSignal(bus, selector)` (`bus-signals.ts`): one signal per selected value, fed by one bus subscription that ends with its owner. This is the only way state reaches components. `onBusEvent(bus, type, listener)` listens to one event type for the owner's life. No `window` global.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Renderer | `renderer-binding.ts` subscribes to the bus and calls a small `RendererPort` (`setLabelsVisible`, `setPaused`, `reset`). It imports no three.js.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

Loading uses the centered 400 × 100 frame from `base/client/ui/loadingGui.gui:10–44`. Its progress bar uses the match power gauge’s striped track and charge gradient. It follows the blocking asset lane when the total byte count is available and sweeps the charge fill from left to right during boot and while the total is unknown. Reduced motion holds the indeterminate fill still. Startup errors and WebGPU support notices keep their localized explanations inside the Classic message frame.

Per-frame values never cross the bus. Only UI-boundary state does (status, backend, viewport, settings, the match's
drawn values). The per-tick values (`bus.live`: the clock, the charge, the active bot's aim, the tick and the sim time;
`subscribeLive`, T-331) serve the debug panel, and a match HUD container reads them once at mount; no match HUD element
subscribes to them (T-413). The aim is not in `MatchHud`: the match feed passes it as `aim` on `match/update`, so a
turning bot never replaces the bus state (T-421). The `?debug` test seam (`window.botzin`) is not a second channel: it is read by the browser test
only and never by the HUD.

## The match HUD

The in-match HUD is the eleven elements of `@botzin/ui` ([`../ui/hud.md`](../ui/hud.md), T-413): `shell/match-hud/`
holds one container per element, the Classic scale layer (`MatchHud.tsx`) and the anchor placements (`hud-layout.ts`).
`Hud.tsx` mounts it after the Classic overlays, so it draws over them as the original's bars draw over its prints. It
mounts with the match and its containers with it; every listener ends with it. The overlays it does not cover stay in
`shell/hud/` (`ClassicHud.tsx`, `PureClassicHud.tsx`): the lag icon and crosshair (original bitmaps from the dev route),
the wind speed and unit, the centre and bottom prints, and the markers of the canvas radar and wind arrow. The wind
readout loads its bitmap font metrics and sheets from the game files of the pinned assets version in a release. The
centre- and bottom-print glyph sheets (`CenterPrint.tsx`) are fetched once per page in anonymous CORS mode, decoded
into `blob:` object URLs held in a module-level cache shared by every dialog (so CSS `background-image` uses the
cached object URL and never issues a second `no-cors` request), and preloaded when the match starts
(`ClassicHud.tsx`) so the first message does not stall.
The removed pieces (the bitmap bars, balance, charge, broadcast, clock, aim boxes, weapon name, tray, chat window and
line, player list) took their styles (`.classic-slot`, `.chat-*`), their bitmaps (`top`, `bottom`, `powerbar`,
`equilibrioprogress`, `hudfill`, `playerlistHudBorderArray`, the weapons' `_n` and `_d`, all off the dev route) and
their layout rules and tests with them.

The HUD is container and presentational: `Hud.tsx` reads the bus and turns clicks into actions, `PureHud.tsx` takes
props and returns markup, so it renders from a literal props object.

The debug panels stay collapsed during a match. A direct `?match` offers the `Debug` tab and F9 to open them. A match
the classic menu launched (`ClassicMatchContext`) is an ordinary game, so it shows neither unless the page is a
`?debug` session in a debug build. Its panels stay in the DOM, collapsed, because the browser harnesses read the
`hud-net-*` test ids there.

## Solid

The shell's components are Solid 2 (`solid-js` and `@solidjs/web` 2.0.3, T-406), rendered through Astro's Solid
integration, `@astrojs/solid-js` 8, installed from a tarball built from Astro's `main` until it is on npm
([ADR 0041](../../adr/0041-astro-solid-integration-8-from-git.md), T-418):

- `astro.config.mjs` registers `integrations: [solid(), pageLocale()]`; the integration compiles JSX with
  `@solidjs/vite-plugin` in `ssr` mode (server code for the build, hydratable DOM code for the browser). TypeScript keeps
  JSX for Solid (`jsx: "preserve"`, `jsxImportSource: "@solidjs/web"`).
- The game page renders `<div id="game"><Game client:load /></div>`: the shell is one island, rendered at build time in
  the page's locale and hydrated in the browser. `pageLocale()` injects `_page-locale.ts` as Astro's
  `before-hydration` script, awaited before the island hydrates
  ([localization](i18n.md#the-page-locale-in-the-browser)). Every module the shell imports runs on the server at build
  time, so module scope and component bodies use no browser API, and what differs between server and browser is read
  in `onSettled` or an effect ([SSR rules](../../best-practices/solidjs.md#ssr-hydration-and-islands)).
- A component runs once. State reaches it as signals (`bus-signals.ts`, [One bus](#one-bus)); setup that needs the
  elements (the engine, the viewport tracker, window key listeners, focus) runs in `onSettled` and returns its cleanup;
  a subscription made in a primitive ends with `onCleanup`. Inline styles are objects keyed by CSS property names with
  their units (`classic-layout.ts` `px`, `placeStyle`); `aria-pressed` and `aria-expanded` are written as `"true"` or
  `"false"`, because Solid writes a boolean attribute as presence.
- `bun test` compiles `.tsx` with `@solidjs/compiler` in the shared server preload (`apps/game/bunfig.toml` names
  `@botzin/ui-testing/preload-server`, T-412, [UI testing](../ui/testing.md#the-shared-setup)). Tests run under Bun's
  `node` export condition, which picks Solid's server builds, so the preload compiles for that renderer (`ssr`, no
  hydration markers) and a markup test calls `renderToString`. The match HUD containers' tests (`*.dom.test.tsx`)
  mount `@botzin/ui` elements and read the DOM through tweens, so they run on the DOM preload instead
  (`apps/game/bunfig.dom.toml`): the `test` script runs `bun test src` without them, then
  `bun --config=bunfig.dom.toml test .dom.test.tsx` (`test:dom` alone).
- Lint: `@botzin/eslint-config/solid`, `eslint-plugin-solid`'s `v2` preset over `*.tsx`.

## Canvas sizing

The backing store is sized in device pixels: `round(css size x devicePixelRatio)` of the stage, measured by
`viewport.ts` with a `ResizeObserver`. A `(resolution: Ndppx)` media query re-measures when the pixel ratio changes
(browser zoom, moving between monitors), because a resize observer does not fire for that alone. The canvas is
outside every CSS `zoom`, so `devicePixelRatio` is exact for it. Odinlite prefers `devicePixelContentBoxSize` for
canvases inside a zoomed subtree; this shell does not, because it was tried first and Chrome with an emulated pixel
ratio (the browser test's `set viewport w h 2`) reports the physical screen's box, giving a 1x backing store at 2x.
The renderer runs at three.js pixel ratio 1 and calls `setSize(deviceWidth, deviceHeight, false)`; CSS (`100% x 100%`)
sizes the element. Camera aspect follows the device size.

## HUD scale

The rule, written in `hud-scale.ts` and pinned by its tests:

```text
scale = clamp( round( min(width / 1280, height / 720) x userScale / 0.25 ) x 0.25 , 0.5 , 3 )
```

`width` and `height` are the CSS size of the stage; `userScale` is the user's multiplier (0.5 to 2 in steps of 0.25,
default 1, changed by the HUD's A- and A+ buttons through the bus). The result is the CSS `zoom` of the HUD root.

| Viewport  | Fit  | Effective scale |
| --------- | ---- | --------------- |
| 960x540   | 0.75 | 0.75            |
| 1280x720  | 1    | 1               |
| 1920x1080 | 1.5  | 1.5             |

What `zoom` does not do, and the two substitutions that make up for it (odinlite `scaling.md`, sections 1 and 4):

- Viewport units are not divided by the zoom, so the root defines `--vw: calc(1vw / var(--ui-scale))` and `--vh`
  likewise, and sizes itself with them. Raw `vw`, `vh` and `dvh` are banned inside the HUD.
- Media queries cannot see a subtree scale. The root is `container-type: inline-size`; container units (`cqi`) and
  container queries resolve against it. The panel's offset is `1.5cqi`, which is how the browser test proves the
  container is where it should be.
- Every length in the HUD derives from `--unit` (`0.5rem`) or `rem`; there are no `px` literals, so the proportions
  hold at any scale.
- `devicePixelRatio` excludes CSS `zoom`. That is why the canvas lives outside the scaled root: a canvas inside it
  would need `devicePixelContentBoxSize` or the measured zoom.
- `getBoundingClientRect()` returns scaled values; `offsetWidth` does not. The test reads the accumulated zoom of the
  canvas as `rect.width / offsetWidth` and asserts it is 1.

The panel is authored 40 units wide, so it measures `320 x scale` real pixels. That is the assertion the browser
test makes at each viewport.

This rule scales the debug panel. The match HUD has its own layer (T-413, [ADR 0035](../../adr/0035-ui-scale-dpi-zoom-and-the-classic-frame.md)):
`createUiScale` with base `frameFit(stage).scale` (box / 800, ADR 0023) times the same user multiplier
(`settings.userScale`), as `zoom` on a layer of `layerUnits(box, scale)` units inside the 4:3 box. While it is up, Ctrl
or Cmd with `+`, `-`, `0` and Ctrl with the wheel step that multiplier (`hud/step-scale` with direction 1, -1 or 0 for
back to 1; option B of ADR 0035 Decision 4), instead of zooming the page. The canvas HUD (radar, wind compass, plates)
follows the same multiplier (ADR 0035 Decision 5, T-420) through two rules in `hud/classic-layout.ts`:

- `classicZoom(stage, userScale)` is the layer's effective scale (`uiScale` of the box fit times the multiplier,
  clamped to 0.5..3) over the box fit: exactly the multiplier while the fit times it is inside the bounds, and exactly
  1 at multiplier 1 for any fit from 0.5 to 3 (a stage from 400x300 CSS pixels up).
- `zoomedRect(inside, box, stageWidth, stageHeight, site, zoom)` scales the control and its inset from its corner. The
  radar keeps the top-right corner and the wind compass the bottom-right corner. Both follow the stage edge on each axis:
  horizontally the side edge, vertically the stage top (radar) or bottom (wind), which on a stage taller than 4:3 lie
  beyond the 4:3 box. Their scale comes from the fitted frame. The wind speed and unit follow the compass to the right.

Differences from odinlite: its HUD scale is only a user setting. Here the fitted scale follows the window, so the
HUD stays the same share of the screen from 960x540 up, and the user multiplier sits on top. A shell with no menus
has nowhere else to put a scale control.

## World labels

Labels are drawn by the renderer, in the WebGPU canvas, never in the DOM (`world-labels.ts`). A label is a camera
facing `Sprite` child of the object it follows, so it moves with the object with no per-frame bookkeeping for
position. Its size is constant on screen in device pixels (`sizeAttenuation: false`): each frame the sprite scale is
set to `2 x px / (deviceHeight x P11)`, where `P11` is the projection matrix's `[1][1]` element, so each texel lands
on one device pixel. The text is rasterised once per string and pixel ratio on a 2D canvas to a `CanvasTexture`
(14 CSS px font, 24 CSS px tall pill) and redrawn when the pixel ratio changes. The label floats 24 CSS px above the
anchor; the browser test reads this back from rendered pixels.

Differences from odinlite (`world-space-elements.md`): odinlite specifies one instanced quad pipeline with an SDF
glyph atlas, so bars, text and icons share two draw calls whatever the actor count. This shell needs one label, so it
uses one sprite per label and a texture per string. It keeps the parts that matter for the port (anchor is a world
position projected by the renderer, constant screen size, no DOM). `HYPOTHESIS`: it will not scale to a full match
with hundreds of labels; the instanced SDF pipeline replaces it when real plates arrive.

## Renderer

`engine.ts`, imported dynamically after mount so three.js stays out of the first chunk.

- WebGPU primary, WebGL 2 Classic fallback, or an accessible refusal (INV-PLATFORM-001, ADR 0066,
  [renderer-backends.md](engine/renderer-backends.md)). `engine/backends/create-renderer.ts` probes for a WebGPU
  adapter first and falls back to three.js's WebGL 2 backend (Classic look only) when WebGPU is unavailable or
  `?renderer=webgl2` is set. When neither backend is available, or three.js chooses a different backend than asked,
  it returns a `RendererUnavailableError`. The HUD then shows a full-viewport `role="alert"` message naming both
  backends; there is no blank canvas. The browser test also launches Chrome without either backend and expects the
  message.
- The renderer reports its backend as the string `webgpu` or `webgl2`. It does not read `constructor.name`, which
  production builds minify.
- One animation loop (`setAnimationLoop`). Scene time advances by frame delta unless paused. With `?clock=manual`
  it advances only through `window.botzin.setTime`, which is how the test places the object exactly.
- Unmount during boot disposes the engine the moment creation resolves. Unmount disposes the loop, the bus
  bindings, the label textures and the GPU device.
- `readFrame` renders offscreen and reads the pixels back, because screenshots of a WebGPU canvas are unreliable.
  `frame-probe.ts` finds the label (magenta pill) and the object (cyan sphere) in those pixels. The match engine's
  `readFrame` goes through the render pipeline (below), not around it.

## Demo scene

A ground plane (the world_1 terrain in dev, through `@botzin/terrain` for the Rust parse and
`@botzin/terrain-view/terrain-mesh` and `terrain-material` for geometry and material), a sun, and one cyan sphere that
orbits at 450 units over an 8 second lap, with the label "Botzin" above it. The motion is `demo-motion.ts`, a pure
function of time. It is a placeholder for an actor that a snapshot will move (INV-STRUCTURE-005); real motion comes
from the simulation.

`@botzin/terrain-view`'s `createTerrainView` owns its own renderer and scene, so the shell uses the renderer-free
factory `createTerrainMesh({ data, textureUrl, position, squareSize })` (T-059) that the viewer itself is built on; it
returns the mesh and the height of the highest sample, and `demo-terrain.ts` no longer assembles the mesh.

## Tests

| Where                                                | What                                                                                                                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/shell/hud-scale.test.ts`                        | The scale rule, snapping, clamping, user multiplier                                                                                                                |
| `src/shell/game-bus.test.ts`                         | Drives the bus: HUD actions reach a fake renderer port, renderer actions reach the HUD selectors and markup, events, isolation of two buses                        |
| `src/shell/match-hud/*.dom.test.tsx`                 | Each match HUD container on a real bus: state and HUD events in, the element's DOM at the start, middle and end of each tween; the layer's anchoring and zoom keys |
| `src/scenes/match/hud-events.test.ts`                | The HUD events: one per change of the charge, the clock and the weapon name, none per tick                                                                         |
| `src/shell/viewport.test.ts`, `renderer/*.test.ts`   | Device-pixel sizing, the demo path, the frame probe                                                                                                                |
| `e2e/run.ts` (`pnpm --filter @botzin/game test:e2e`) | Builds, serves `astro preview` and `astro dev`, and drives Chrome through agent-browser: the six checks listed at the top of the file                              |

On Linux the browser runs headed on a virtual display (agent-browser starts Xvfb) because WebGPU finds no adapter
under Wayland; `BOTZIN_HEADLESS` keeps the caller's display.

## Simulation loop

In development the match reads `content.json`, the simulation's `terrain.ter`, and `shapes.blob` from
`/__dev/sim/dev/<map>/`. Generate each map's documents with `sim-derive derive` into `work/sim/dev/<map>/`
([tool options](../../../tooling/index.md#sim-derive)). The simulation receives these documents; terrain geometry and
LOD use the same derived terrain, while the renderer reads the original terrain separately for its material layers.
`?sim=<version>` names a released sim: the page reads it (`_page-params.ts`, `versions.sim`, `dev` without it), the
match's `resolve` accepts `dev` or a dated version, and `loadSimFiles(map, sim)` loads the working tree's files for `dev`
and, for a released version, the sim base's `release.json` and its listed files, each hashed before use (versions.md,
"Integrity"). The terrain module and the environment's terrain file still come from the dev routes (client code and
renderer assets). A map without a terrain block supplies a zero-byte terrain document. The shell skips the terrain module and materials for that map. The simulation module's compilation is shared across
same-build loads; each match instantiates it anew (see [world and boot](scenes/match.md#world-and-boot)).

`?match` (dev only, see below) replaces the demo scene with one local match: world_1, two `Bot01Shape` bots on opposite
teams with `SingleCannon`, hot-seat in one browser, no network (T-060 adds it). The shell runs the Rust simulation in
WebAssembly on a fixed tick and only moves bytes; no game rule is in TypeScript (INV-STRUCTURE-005).

```text
wall clock -> fixed-loop (tickMs) -> encode TickInputs -> botzin_sim_step -> botzin_sim_snapshot(alpha)
   -> @botzin/snapshot reader -> RenderSnapshot { prev, curr, alpha, hud, events }
        -> renderer: lerp(prev, curr, alpha) per entity, camera, labels      (every frame)
        -> bus 'match/update' (phase, clock, HP, ammo, power, tick, last event) (every tick)
```

| Part          | Where                                                                                                     | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Module        | `packages/sim` `cdylib` (`ffi.rs`), built by `rust-gate build-wasm` to `dist/botzin_sim.wasm`, no imports | C ABI, scalar arguments, no glue (ADR 0007). The shell hands it four byte buffers (content JSON, derived terrain, setup JSON, collision blob); `botzin_sim_create_with_shapes` returns a handle that is never null, `botzin_sim_error` says whether it runs                                                                                                                                                                                                                                                                                                                                                   |
| Inputs        | `botzin_sim_step(handle, ptr, len)`                                                                       | One MessagePack `TickInputs` for `tick + 1` through `botzin-input-codec`; the TypeScript encoder (`tick-inputs.ts`) writes the Rust struct's key order and `Math.fround`s floats, and is tested against the golden bytes of `packages/input-codec/fixtures/tick-inputs.json`. Length 0 steps with neutral inputs. A wrong tick or damaged bytes return a code and change nothing                                                                                                                                                                                                                              |
| Snapshot      | `botzin_sim_snapshot(handle, alpha)`                                                                      | Writes layout v2 with `botzin-snapshot`; the shell copies the bytes and reads them with `@botzin/snapshot`. The tail (HUD and events) is written once per tick; a second snapshot of the same tick has tail length 0, and the reader keeps the previous one (the driver reports each event id once). `prev` is the state one tick earlier, `alpha` is the shell's accumulator over `tickMs` (ADR 0006), clamped to `[0, 1)` in `ffi.rs` (`clamp_alpha`, the largest `f32` below 1; the `f32` parameter rounds a double above `1 - 2^-25` to 1, T-375), for `botzin_sim_snapshot` and `botzin_sim_frame` alike |
| Tick loop     | `scenes/match/sim/fixed-loop.ts`                                                                          | `tickMs` comes from the module (`ruleset.tickMs`, 32), never a constant in TypeScript. A frame feeds at most 250 ms and runs at most 10 ticks; a longer stall is dropped, not replayed. The loop is pure and tested to give the same ticks however time is sliced                                                                                                                                                                                                                                                                                                                                             |
| Interpolation | `render-kit/interpolation.ts`                                                                             | `lerp(prev, curr, alpha)`; headings take the short arc. Torque `(x, y, z)` is scene `(x, z, -y)`, the mapping of the terrain mesh                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Terrain       | `@botzin/terrain-view/terrain-factory`                                                                    | The placement (`position`, `squareSize`) is read from `maps.<id>.terrain` in the content (T-058). The mesh splits each square along the diagonal the engine's collision uses, `((x ^ y) & 1) == 0` is `Split45` (`terrData.cc:1552`), so a body standing on the simulation's ground stands on the drawn surface                                                                                                                                                                                                                                                                                               |
| Bots          | `render-kit/shapes/shape-template.ts`                                                                     | The converted `player.glb` (T-011, T-041: model faces +Z, Z-up mapped to `(-x, z, y)`), reduced to the largest detail level per DTS object, one `SkeletonUtils.clone` per bot, the `root` sequence looping. A holder is moved and turned to the interpolated pose; the model inside is turned half a turn so it faces the scene's -Z, where Torque's +Y points. A projectile is an orange sphere. Animation threads: see Animation. `HYPOTHESIS`: the opacity of a respawn fade and the other action sequences (`gr*`, `die1`, `impact`, strafe) are not mapped yet                                           |
| Camera        | `scenes/match/camera-rig.ts`                                                                              | Behind and above `camera.follow` of the snapshot, which the simulation chooses (the active bot, then the followed projectile after `shot.cameraFollowDelayMs`)                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| HUD           | `game-bus.ts` `match/update`, `PureHud.tsx` `MatchPanel`                                                  | The bus carries `MatchHud`: phase, turn, active client, clock, each bot's health, ammo, power, tick, last event kind. It changes at tick rate and is replaced only when a shown value changed (`sameMatch`). Health is read from a separate export, `botzin_sim_health_ptr`, because snapshot v2 carries no damage (see Open)                                                                                                                                                                                                                                                                                 |
| Input         | `scenes/match/sim/input-source.ts`, `scripted-inputs.ts`                                                  | Hot-seat: the space bar is the trigger and goes to every client; the simulation counts only the active client's. `?script=fire` holds the trigger for 10 ticks once, in the first active phase, for the browser test                                                                                                                                                                                                                                                                                                                                                                                          |
| Dev only      | `astro.config.mjs`, `engine/assets/dev-assets.ts`                                                         | `/__dev/sim.wasm`, the derived `/__dev/sim/dev/<map>/` documents and renderer assets are served behind an allow-list and `apply: 'serve'`. `Game.tsx` reaches the match in every build (T-392, owner answer Q17); a production host serves no `/__dev/` route, so `devManifest` reports every group missing and the match stops at its boot with the reason. A production build still holds no scripted input (built only under `DEBUG_BUILD`), no dev camera or pose markers (behind `import.meta.env.DEV`) and no lever registry (`Game.tsx` imports it only behind the debug gate)                         |
| Seam          | `?debug`                                                                                                  | `window.botzin.match`: `advance(ms)` (feeds the loop in frame-sized slices), `snapshot()`, `frames()`, `focus(id)` and `inspect()` (per bot: scene position against the snapshot's, a ray down to the terrain mesh, and the number of pixels that change in a window around it when the bots are hidden). `?clock=manual` stops the wall clock, so the test steps the same loop by hand. `camera(text)` (`null` releases) and `cameraState()` place, release and read the frozen camera (Debug flags)                                                                                                         |

What the simulation still stubs (T-059 asserts what it emits and invents nothing): the projectile is
`FixedFlight` (spawned at the shooter, removed after `STUB_FLIGHT_MS` = 1500 ms, no damage, so every HP stays full; T-037,
T-047), bots do not move (`yaw`, `pitch` and `axes` are not applied, T-049), the charge curve is a `HYPOTHESIS` (T-037),
and static shapes (`TSStatic`) have no collision. Some spawn spheres stand on a static platform over a river bed
(seed `[1, 2]` puts a bot at z 69 over terrain at 0); the shell draws no statics yet, so the default seed is `[2, 3]`,
where both bots land on terrain. `inspect()` measures the spawn lift of 1 unit above the cast hit.

Measured on the Linux host (headed Chrome on Xvfb, a software WebGPU adapter): about 4 frames per second at
1280x720 with the 131 072-triangle terrain, so the 250 ms frame cap drops time there; the test compares the ticks run
with the time the loop was fed, not with the wall clock.

## Animation

T-065. `scenes/match/data/image-animation-table.ts` (the mapping, as data), `scenes/match/animation-driver.ts` (drives the kit's pose state and clip player, `render-kit/animation/`, with no `AnimationMixer`, T-369, T-383) and `render-kit/shapes/shape-template.ts`
(shape loading). The simulation decides the image state; the shell only names the clip it selects (INV-STRUCTURE-005).
The original has two separate sets of threads, and the port keeps them apart:

| Thread | Plays on                                              | Chosen by                                                                                                                                                                                                                                                                  | Evidence                                                                                        |
| ------ | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Root   | bot (`player.glb`), looping                           | the mounted weapon's `itemType`: `shot<itemType>root`, `root` with none. Not the image state                                                                                                                                                                               | `player.cs:1506-1521` (`setItemAnim`, `setNormalAnim`), `:1445` (`equipItem`)                   |
| Arm    | bot, paused, additive                                 | `shot<itemType>look`, `look` with none; position `(pitch - min) / (max - min)` over the stock +-80 deg                                                                                                                                                                     | `player.cc:1772-1777`, `:930` (time scale 0), `:107` (`mArmRange`); `HYPOTHESIS`: stock range   |
| Image  | the weapon shape (`weapon.glb`) on the bot's `Mount0` | the image state: Activate `activate`, Fire `fire` (`Firing` for the vulcan guns and G2 cannons), Reload `reload`, NoAmmo `noammo`; Preactivate, Ready, Power, StartFire and DryFire have none, so the clip is kept. Entering restarts it, `timeScale = duration / timeout` | `singlecannon.cs:258-295` (and the other 28 weapons), `shapeImage.cc:1591-1615` (stock TGE 1.4) |

- `itemType` is `rifle` for 14 weapons, `pistol` 6, `backpack` 4, `ranged` 3, `launcher` 1 (all 29 in `WEAPON_IMAGES`). The player
  shape has no `shotrangedroot`, so a `ranged` weapon keeps the previous root and arm clip (a sequence the shape lacks leaves
  the thread as it was, `Player::setArmThread` returns false).
- Blend sequences (`look`, `shot*look`) store deltas that stock post-multiplies onto the other threads; three.js plays them
  with `AdditiveAnimationBlendMode` and no re-referencing. Looked at once in a screenshot only; no pixel check.
- State timeouts come from the content (`weapons.<key>.image.activateMs / startFireMs / fireMs / reloadMs`), never a constant.
  SingleCannon: `activate` 1.6 s over 0.6 s is x2.67, `fire` 0.333 s over 0.2 s x1.67, `reload` 1 s over 0.8 s x1.25.
- The state is read once per drawn frame (`place`), so a state shorter than a frame is not seen at the frame rate of the
  software adapter (about 4 fps). The seam (`window.botzin.match.clips()`) draws the latest snapshot first; the test steps 32 ms
  (one tick) at a time.
- Seam: `match.clips()` returns per bot `rootClip`, `armClip`, `armPosition`, `imageState`, `imageSequence` (the sequence the
  thread selected, sticky), `imageClip` (the clip on the weapon shape), `imageScale`, `weapon`, `weaponLoaded`.
- The weapon shape loads from `/__dev/weapons/<name>/weapon.glb` (an allow-listed route in `astro.config.mjs`, announced by
  `weapons: true` in the dev manifest, `dev-assets.ts`); a server without it draws no weapon and the test then asserts only the
  selected sequences. With the route the test asserts `imageClip` (`activate`, `fire`, `reload`) and `imageScale` too.
- Not done: death (`die1`, `player.cs:1418`), `impact`, `gr*` and strafe clips, which the original sets from script events the
  simulation does not emit; the turn phase picks no clip in the original (the image state does).

## Audio

T-079; split by T-387 into the engine's context, the render kit's player and the match's module ([engine/audio.md](engine/audio.md#today)): `scenes/match/tick-fanout.ts` `onTick` calls
`sound.handleTick(report)` with the same tick report the HUD gets (and `dispose` closes it). Dev only, like the match: the sounds come
from `/__dev/sound/<dir>/<name>.ogg` (allow-listed in `astro.config.mjs`; the converted Ogg of `work/converted/data/sound`, else the
original of `work/assets/data/sound`), so no sound file is in the build ([release asset staging](../release/versions.md#static-release-staging)). The player holds no rule
(INV-STRUCTURE-005): the simulation says what happened, `audio-table.ts` says what the original plays for it.
The **Positional audio** switch (T-554; lobby drawer and Classic Options, More settings, Audio group) only changes the blimp loop's distance model; the [audio spec](engine/audio.md#positional-audio-setting) owns the rule.

| Event (snapshot)                                    | Original profile                                                       | File                                 | Plays as                                                              | Evidence                                                                                                                                                                    |
| --------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shotFired`                                         | `SingleCannonFireSound` (`AssaultRifleFireSound` for that weapon)      | `weapons/singlecannon_firing.ogg`    | `AudioClose3d`: 3D, ref 10, max 30, no loop, volume 1, at the shooter | `singlecannon.cs:1-5`, `:279` `stateSound["4"]` (Fire state); `audioProfiles.cs:21-28`                                                                                      |
| `explosion`                                         | `SingleCannonExplosionSound` (the underwater explosion names the same) | `weapons/singlecannon_explosion.ogg` | `AudioDefault3d`: 3D, ref 20, max 60, no loop, at the explosion       | `singlecannon.cs:11-15`, `:23`, `:55` `soundProfile`; `audioProfiles.cs:13-20`                                                                                              |
| `killed`                                            | `PlayerExplosionSound`, 1000 ms later                                  | `player/bot_explosion.ogg`           | `AudioClose3d`, at the bot                                            | `player.cs:1362` `schedule(1000, playAudio, 0, PlayerExplosionSound)`, `:111-115`; `playDeathCry` (`:1353`) names `DeathCrySound`, which no script defines, so it is silent |
| `clockWarning`                                      | `AudioClockEnding`                                                     | `gui/timeout.ogg`                    | `Audio2DClient`: 2D, no loop, volume 1                                | `base/client/audioProfiles.cs:9-24`, `base/client/game.cs:21-25`; `server/game.cs:236` (5 s before the turn ends), `:318-321`                                               |
| `damaged`                                           | none (`playPain` plays `PainCrySound`, undefined)                      |                                      |                                                                       | `player.cs:1313`, `:1434`                                                                                                                                                   |
| `turnStarted`, `spawned`, `windChanged`, `gameOver` | none                                                                   |                                      |                                                                       | `client/game.cs:1-4` (`StartTurn` only sets the clock); no sound call in `server/game.cs` or `player.cs` for the others                                                     |

The task's "turn change" and "damage" sounds do not exist in the original, so none is played; `audio-table.ts` records the reason
next to each silent kind. The SingleCannon projectile has no flight sound (`SingleCannonProjectile` names none; `singlecannon.cs:84-114`),
so there is no loop. Channel volume: `$SimAudioType` is channel 2, `$pref::Audio::channelVolume2 = 1.0`, master 1.0
(`client/defaults.cs:51-53`); `AudioMusic` (type 1) would play at 0.6.

- Positional: a `PannerNode` (`inverse`, `refDistance`, `maxDistance`, `rolloffFactor` 1, `equalpower`) at the Torque position mapped
  to the scene `(x, z, -y)`. The original's model is OpenAL `AL_INVERSE_DISTANCE` (`tge:audio/audio.cc:2429`), whose gain beyond
  `maxDistance` is 0 because `alxUpdateMaxDistance` zeroes it (`audio.cc:2020-2043`; the game sets
  `$pref::Audio::forceMaxDistanceUpdate = 1`, `defaults.cs:49`). Web Audio's `inverse` model never reaches 0, so a source at or beyond
  `maxDistance` of the listener at its start gets a gain node at 0. `HYPOTHESIS`: gain inside the reference distance is 1 (Web Audio's
  clamp); stock TGE's "no min distance clamping" comment (`audio.cc:2428`) might mean more.
- Listener: the entity the snapshot's `camera.follow` names (`HYPOTHESIS`: the camera sits 2 to 18 units from it), facing the bot's
  yaw (`-sin yaw, 0, -cos yaw`); with no followed entity (the tick a projectile is removed) the previous listener stands, which is why an
  explosion is heard from where the shell was.
- Autoplay: a context created before a user gesture logs a console warning, so it is created on the first `keydown` or `pointerdown`
  (the match starts with the space bar) and the sounds are decoded then. Events before the gesture are not heard.
- Mission audio (T-080): `src/scenes/match/data/ambient-table.ts` holds the cited data and `scenes/match/audio.ts` plays it on the same first gesture
  (`createMatchAudio({ mission })`, default `'world_1'`, `null` for none). The emitters are the 8 `AudioEmitter` objects of
  `world_1.mis` (`:911-1128`): `SND_BG` (`SFX_WindLow`, `lowwind_loop.ogg`, volume 0.05, `is3D 0`, so a 2D loop and its position is unused),
  2 `SND_Wind` (`SFX_Wind`, `wind_loop.ogg`, 0.3, ref 3, max 100), 3 `SND_Water` (`SFX_River`, `river_loop.ogg`, 0.5, ref 3, max 50) and
  2 `SND_OUTDOOR` (`SFX_Outdoor`, `outdoor_loop.ogg`, 0.5, ref 25, max 50), each `isLooping 1`, `loopCount -1`, `type 2` (sim channel, 1.0).
  Every emitter sets `useProfileDescription = 0`, so the emitter's own fields are the description and the profile gives only the file
  (`tge:game/audioEmitter.cc:139-146`, `:232-237`). Their positions are the Torque ones mapped to scene `(x, z, -y)`. A 3D loop is a
  `PannerNode` as above and is silenced or restored each tick by its distance to the listener (`alxUpdateMaxDistance` zeroes a source at or
  beyond `maxDistance`; the emitters' `muteAtMaxDistance 1` is a Botzin-only field that says the same, `HYPOTHESIS`). The music is
  `MissionInfo.track = base/data/sound/bgm/world_1.ogg` (`world_1.mis:7`, `missionList.cs:10`), read at `missionDownload.cs:42` and
  played 3 s after `clientCmdMissionStart` (`mission.cs:19`, `schedule("3000", ...)`) by `playMusic` (`audioProfiles.cs:32-61`) as
  `AudioMusic` (2D, looping, streamed, `$MusicAudioType` = channel 1, `$pref::Audio::channelVolume1 = 0.6`, `defaults.cs:52`), so gain 0.6.
  The port counts the 3 s from the player's creation (the match boot), less the time already passed when the gesture arrives.
  `$PlayMusic` is 1 only if `isSecureBuild()` (`base/main.cs:13-15`; `HYPOTHESIS`: true in the shipped game), so the track plays.
  Not done or `HYPOTHESIS`: `minDistance 20` (a Botzin-only field, no effect found); TGE passes every gain through `linearToDB`
  (`tge:audio/audio.cc:482`, `:2309-2316`, a stepped table that lowers mid gains, 0.5 to about 0.12), which is not applied here (the gain is the
  linear product), so the loops may be louder than the original's if Botzin keeps that stock path; the emitter's ghosting range (every
  emitter plays from the start); `dirigible` movie sounds.
- Not done: footfalls, weapon switch and pickups (they need movement and items); the clock
  warning is not stopped when the turn clock reaches 0 early (`client/game.cs:6-12`); `gr*` gesture sounds (`player.cs:1401-1412`,
  a player command, not a match event). `gui/timeout.ogg` is not in the T-060 asset pack (it is an original Ogg, served from `work/assets`).
- Test: `src/scenes/match/audio*.test.ts`, `src/scenes/match/audio/*.test.ts` and `src/render-kit/audio/*.test.ts` (the table and a fake `AudioContext`: gating on a gesture, graph, distances, cull, delay, 2D) and
  `e2e/audio.ts` in `test:e2e`: a Web Audio spy records every `AudioBufferSourceNode.start()` with its buffer and downstream graph;
  the test decodes the expected files itself and matches length, channels and a sample checksum. Run 2026-10-30: 1 `shotFired`,
  1 `explosion`, 1 `clockWarning`, 3 starts for 3 sounding events (and `turnStarted` and `damaged` started nothing), console empty.
  T-080 adds two checks: the test parses `world_1.mis` and `server/audioProfiles.cs` itself and asserts each of the 8 emitters starts its file as a loop at its
  position with its volume and distances (gain 0 when the listener at the start is at or beyond `maxDistance`; 9 loops in all) and that
  `bgm/world_1.ogg` starts once, looping, 2D, gain 0.6, at most 3 s ahead. Run 2026-10-30: both PASS, console empty.
  No kill is reached by the single scripted shot, so `killed` is covered by the unit test only.

## Networking

`?match#r=<room id>&s=<secret>` plays the same match as `?match` against another browser (T-066, dev only, like the
local match). `?match&host` makes a fresh room and rewrites the address bar to the shareable URL without `host`; the
other player opens that URL. The room id and secret travel only in the fragment (INV-NET-003); a fragment that is
present but unusable is an error, never a silent local match. `scenes/match/net/room.ts` chooses; `?lag=<ms>` delays every
received rollback frame, `?jitter=<ms>` adds a uniform `0..jitter` ms to each frame's hold (so frames reorder) and
`?loss=<0..1>` drops that fraction of them (test knobs for a high-ping link, never game settings; T-516).

```text
page A                                                                 page B
 pump (setInterval 8 ms) -> net-driver -> botzin_net_step(local input) ...
   botzin_net_outgoing -> bytes -> net-link -> Transport.send(peer, 'unreliable', bytes) ==> onFrame -> botzin_net_receive
```

| Part         | Where                                                                      | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Transport    | `scenes/match/net/net-link.ts`, `@botzin/transport/trystero`               | Trystero over public Nostr relays, no TURN servers configured (`direct` ICE, INV-NET-003). One opponent per room; the lower transport id plays client 0, so both sides agree without a message. Frames are opaque bytes on the `unreliable` channel; a refused send is a lost packet                                                                                                                                                        |
| Session      | `packages/sim/src/net/` (`NetSession`), C ABI `botzin_net_*`               | The module owns everything else: stamping local inputs for tick `n + D`, predicting the other client by repeating its last input (edge actions removed), rollback and re-simulation from a ring of `W = 8` saved `MatchState`s, confirmed ticks and their FNV-1a hashes, the checkpoint hash every 30 ticks, and the ADR 0010 delay controller (`net/delay.rs`). The shell passes `performance.now()` for the controller only               |
| Messages     | `net/message.rs`                                                           | One odinlite MessagePack object `{ seq, sent, echo, delay, rise, fall, ack, hashes, frames }`; each frame is a `TickInputs` from `botzin-input-codec` carried as bytes. Each message repeats every input the peer has not acknowledged (at most 100), so loss and reordering cost nothing. A sandbox match adds `cmds` (at most 32 `[tick, command bytes]`) only when it carries a command ([sandbox rooms](scenes/match.md#sandbox-rooms)) |
| Loop         | `scenes/match/net/net-driver.ts`, `scenes/match/net/net-session.ts` `pump` | The fixed loop runs on its own 8 ms timer, not on the draw rate, so a slow frame never delays inputs the other peer waits for. `botzin_net_ready` is asked before input is sampled; a full window (8 unconfirmed ticks) stalls and the rest of the frame is dropped, never replayed                                                                                                                                                         |
| Snapshot     | `botzin_sim_snapshot`                                                      | Same layout v2. Events are reported only for confirmed ticks (a speculative tick can still change), once, in tick order. A rollback that changes the latest tick's state without moving the tick marks the tail stale, so the HUD is written again                                                                                                                                                                                          |
| HUD and seam | `PureHud.tsx` `NetPanel`, `window.botzin.net` behind `?debug`              | `net/update` on the bus carries status, client, delay, confirmed tick, rollbacks, stalls, predicted ticks, desync. The seam: `status()`, `info()`, `stats()`, `hashes(from)`, `events()`, `limit(tick)` (a pause that keeps messages flowing, so both pages settle on one tick)                                                                                                                                                             |

Limits (`HYPOTHESIS` unless measured): two peers only (the acknowledgement is one number); no time sync, so the faster
peer stalls at the window (the stall is the lockstep); a departure is local (`peerLeft`: missing inputs are neutral,
agreement on the departure tick is untested beyond two peers); the room's Nostr relays are public and flaky, so the
browser test needs internet (`pnpm --filter @botzin/game test:e2e:net`, not part of `test:e2e` or `pnpm test`);
yaw, pitch, axes are not applied by the simulation yet (T-049), so a rollback today is caused by trigger changes only.

Test (`e2e/net.ts`): two agent-browser sessions open one URL with `?lag=60`, play to turn 3 with `?script=fire`, pause on a
common tick, and compare the hash of every confirmed tick, the HUDs, the counters and the console. Run 2026-10-30: 750
and 754 hashes equal on both pages, delay rose to 2 (RTT 120 ms plus stalls), `maxDepth` 2 and 3, console empty.

## Debug flags (T-096)

All of these exist only in the dev server (`import.meta.env.DEV`) and, except `?match`, only with `?debug`; the production
build ignores them, and `e2e/camera.ts` checks the page and greps the built files for the seam module.

| Flag                               | Effect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `?match`                           | Boots the match engine instead of the demo scene (dev only, [release asset staging](../release/versions.md#static-release-staging))                                                                                                                                                                                                                                                                                                                                                                 |
| `?debug`                           | Installs `window.botzin.match` and the performance probes                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `?clock=manual`                    | Stops the wall clock; the test feeds time with `match.advance(ms)`                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `?script=fire`                     | Holds the trigger for 10 ticks once, in the first active phase                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `?camera=<x,y,z>;<tx,ty,tz>;<fov>` | Places and freezes the match camera: eye and look-at point in **Torque world coordinates** (x east, y north, z up), then the field of view in degrees. A bare number or `v` suffix is the vertical FOV (three.js'); an `h` suffix is Torque's horizontal one, converted to vertical at the live aspect, so a resize keeps the horizontal angle. The camera stops following the match until `match.camera(null)` releases it. A malformed value is refused with a logged warning and changes nothing |
| `?inspector`                       | Attaches the three.js Inspector to the match renderer, with the Parameters panel (needs `?match&debug`; see Dev inspector)                                                                                                                                                                                                                                                                                                                                                                          |

`renderer/dev-camera.ts` holds the parser and the conversion, with no rules in it: Torque `(x, y, z)` is scene `(x, z, -y)`
(the same mapping as the terrain mesh and `render-kit/interpolation.ts`), the camera's up is scene +y, and `lookAt` aims it. The
unit test `dev-camera.test.ts` checks the conversion against the `work/t-087/camera.md` camera (scene position
(33.6457, 88.4487, 313.2320) from Torque (33.6457, -313.2320, 88.4487), aim at holder + (0, 1, 0)) and against the
reference rotations. The three reference cameras are in `e2e/camera.ts`, each `90h` at 1024x768.

The reference captures are `work/t-087/original/port-ref.png`, `work/t-089/original/port-ref.png` and
`work/t-093/original/port-ref.png`, saved each time `test:e2e` runs (HUD overlay included, as the earlier port captures).
Side by side with `sky-water.png` and `sun-bot.png`, the horizon, the terrain slope and the static props sit in the same
screen places, which supports (does not prove) both the inverted-matrix reading of the stored camera and the horizontal
reading of FOV 1.5708 rad that the READMEs list as hypotheses. The bots and sky details differ because the port's match
state is not the original's.

## Dev inspector (T-095)

The match renderer can run r186's three.js Inspector, dev server only, for performance work and troubleshooting. Open
`http://localhost:4321/?match&debug&inspector` (`pnpm --filter @botzin/game dev`; add `&clock=manual` to freeze the
simulation clock while you look). The production build ignores the flag: `scenes/match/scene.ts` imports
`debug/dev-inspector.ts` with a dynamic `import()` behind `import.meta.env.DEV && ?debug`, and `scenes/match/scene.ts`
itself is only reachable in dev, so the Inspector, its add-ons and the panel never enter `dist`
(`e2e/inspector.ts` loads the preview page with the flag, and greps every built file for the Inspector's own strings;
`dev-inspector.test.ts` repeats the grep whenever `dist` exists). The default `?match` page is unchanged: no panel, no
extra pipeline stage, no stored Inspector state (`inspectorDefaultChecks`).

How to use it:

- The toggle at the top right of the page (live FPS, with a sliders icon for the built-in **Parameters** panel) opens
  the panel: the tabbed panel at the bottom, and the Parameters groups beside it.
- **Performance** (CPU and GPU time per render pass, FPS graph), **Memory** (`renderer.info`: geometries, textures,
  programs, render targets, sizes), **Timeline** (press record, stop, then walk a frame's render passes and draw calls),
  **Console** (three.js's own messages, plus one line per simulation event: `botzin: tick 231 shotFired`),
  **Viewer** (the scene pass, listed as `Scene / colour`: the pipeline's `inspector` stage marks it), **Settings**
  (overdraw view, stack-trace capture, extensions, where the panel keeps its state).
- Extensions are switched on in **Settings, Extensions**: **Color Grading** (a LUT editor; it adds its tab) and **TSL Graph**
  (adds its tab, which embeds the third-party editor at `https://www.tsl-graph.xyz/editor/standalone` in an iframe: it
  needs the network, and a picked material's graph is posted to that page. Leave it off when that is not wanted).
  The Settings tab loads them with `import(new URL(url, import.meta.url))`, which Vite's pre-bundled copy resolves to the
  wrong folder, so `dev-inspector.ts` replaces that loader with literal imports of the two add-ons.
- The panel keeps its state (open tab, active extensions) in `localStorage` under `threejs-inspector`, per page URL by
  default (Settings, Storage).

### Parameters

`inspector.createParameters(group)` makes one collapsible group per system. Every control is typed (drop-down, slider,
number, checkbox, colour, text) and live: a value changed anywhere else (the camera follow, the simulation) is pushed
into the control within 100 ms, and a change in the control is written straight to the live object.

| Group                   | Controls                                                                                                                                                                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Render pipeline         | One checkbox per stage (`pipeline.setStage`; the scene and output stages are required and locked), the `inspector` stage (it marks the Viewer node), read-outs of the scene target (type, MSAA samples) and the output buffer type                          |
| Tone mapping and output | Tone mapping operator (None to AgX, Neutral), output colour space (sRGB, linear), exposure. They go through `pipeline.setOutput`, which rebuilds the `output` stage: ADR 0015 fixes the shipped values at identity and sRGB, so this is how a look is tried |
| Fog                     | Colour, start distance, visible distance. One `FogModel.setFog` moves the scene's `fogNode`, the terrain, the water's last pass, the sky bans and the viewport clear together                                                                               |
| Sky                     | Draw the sky box, draw the fog bans, a read-out of the lower ban height                                                                                                                                                                                     |
| Water                   | Draw the water, wave height, flow rate, flow angle (uniforms the water already read), a read-out of the water clock                                                                                                                                         |
| Sun and lighting        | Sun colour, ambient colour, azimuth, elevation, real-time shadows. The DTS shading and the lights follow (`SceneLighting.setSunLight`); the terrain's baked lightmap and the water's specular do not: they read the mission's constants                     |
| Pixel ratio             | The cap on the backing-store pixel ratio (`MAX_RENDER_DPR`, 1.75 by default), read-outs of the device ratio and the canvas size                                                                                                                             |
| Camera                  | Vertical field of view, near, far, the follow offset (x, y, z); read-outs of the position and of whether `?camera=` froze it                                                                                                                                |
| Interpolation           | Draw entities between their last two ticks (off draws the latest tick's pose); a read-out of the snapshot alpha                                                                                                                                             |
| Scene layers            | Draw the terrain, the statics, the foliage                                                                                                                                                                                                                  |
| Simulation (read-only)  | Tick, ticks run, confirmed tick, snapshot size (bytes) and entity and event counts, rollback depth (unconfirmed ticks, and the module's maximum), rollbacks, input delay (and its maximum), RTT, net status                                                 |

The defaults are the shipped look: with every control at its starting value the frame is bit for bit the one without the
panel (`e2e/inspector.ts` restores each control and compares the readback hash).

**The simulation group is read-only (INV-DATA-001).** Its values come from the snapshot the renderer already holds, from
the driver's counters, from the rollback session's `stats()` (at most four times a second, as the network panel) and from
a length note on the snapshot bytes (`scenes/match/debug-seam.ts` `metered`, which passes the bytes on unchanged). Its controls are
disabled and their setters do nothing; a test forges a change event on them and checks that the tick does not move. The
panel never calls a session method (`dev-inspector.test.ts`). Two values are approximations: the module reports no
round-trip time, so **RTT** is the configured artificial one (`?lag=` twice, 0 on a local match); and **rollback depth** is
the unconfirmed window (`tick - confirmedTick`), with the module's `maxDepth` beside it.

Color Grading hooks `RenderPipeline.prototype.render` to find the match's pipeline (`ColorGrading.js:36-50`) and wraps its
`outputNode` in a LUT only while its own live switch ("scene grading", off at load) is on (`ColorGrading.js:2378-2521`).
`e2e/inspector.ts` checks that both extension tabs load with their content and leave the frame and the console as they
were; it does not switch scene grading on, so how a graded frame interacts with the `output` stage is `HYPOTHESIS`
(untested).

## Open

- Localisation of status copy (English only today).
- Adaptive resolution and a debug panel.
- Snapshot v3 needs the damage level (or remaining health) per bot; until then the HUD reads the health export (mail to T-058's owner in `docs/mail/T-058.md`).
- Static shapes of the mission (bridges, platforms, trees) are neither drawn nor collided.
- Movement and aim input (T-049), the charge and flight (T-037, T-047).

## Performance

T-078's `pnpm --filter @botzin/game test:perf --native` runs a dev-only match in agent-browser, using
Chrome's [mid-tier mobile CPU throttle](https://developer.chrome.com/docs/devtools/device-mode) (4×), an
800 × 360 CSS-pixel landscape viewport and DPR 2.75. The viewport and DPR are a test configuration, not a
particular phone. The simulation runs on the real clock (its pump does work under the throttle). When the turn is active the harness
presses and releases Space (the trigger fires on release) so a projectile flies inside the window; the projectile
lives about one second and a turn about twenty, so it is airborne for a few dozen of the window's frames, not
all of them. The snapshot must show a projectile in at least 20 window frames. After 60 warm-up frames,
sampling ends at 600 attributed GPU samples or 660 window frames, whichever comes first. A resolve overlapping
the next frame is dropped and counted. CPU p95 must be at most 8 ms over all window frames and separately
over airborne frames; GPU p95 must be at most 0.45 ms over the 600 attributed samples and separately over at
least 15 attributed airborne samples. The tick must advance at least 300 across the window.
The debug renderer measures simulation and render spans with `performance.measure`, resolves WebGPU timestamp
queries (or reports the queue completion interval as an upper bound) and lists non-node materials. The native
run enables [WebGPU developer features](https://developer.chrome.com/docs/web-platform/webgpu/developer-features)
to avoid timestamp quantization. The default Xvfb WebGPU adapter is SwiftShader and is diagnostic only.

The match renderer caps the backing-store DPR at 1.75: below that it uses the display DPR, above it renders at
1.75 while keeping the CSS viewport and aspect ratio. At the emulated DPR 2.75 this changes the render resolution
from 2200 × 990 to 1400 × 630. Texture memory includes render targets and therefore varies with resolution.

Attempt 2 on the RTX 3070, under concurrent host load: at full DPR, CPU p50/p95 1.5/4.5 ms; at DPR 2,
1.4/3.4 ms and GPU p50/p95 0.493/0.508 ms for 568 attributable samples; at DPR 1.75, CPU 1.5/5.2 ms and GPU
0.308/0.417 ms for 518 attributable samples. These GPU percentiles are **diagnostic**, not an oracle pass: three.js
resolves asynchronously and some results combine multiple frames. The harness rejects those and fails unless all
600 GPU samples are attributable. The held simulation means its pump is idle during sampling, so the CPU number
also does not demonstrate active simulation cost. At DPR 1.75 the scene reported 18 draws, 134,205 triangles,
15,048,363 texture bytes and no non-node materials; rAF p50/p95 was 16.7/16.7 ms. Real-phone 60 fps remains
`HYPOTHESIS`; emulation and the desktop GPU do not model a phone GPU.

The final attempt-2 native rerun measured CPU 1.2/2.4 ms, GPU 0.403/0.431 ms on 594 valid samples,
and rAF 16.7/16.8 ms. SwiftShader measured CPU 2.6/4.9 ms and rAF 249.9/366.7 ms; all its GPU query
results overlapped and none were attributable. Neither run meets the oracle; the harness explicitly fails while
the simulation is idle and when per-frame GPU samples are missing.

Attempt 3 (RTX 3070, three runs, host load 16 to 24; **unlocked clocks, not a reference-clock measurement**): 600 of 600 attributed GPU samples, simulation active
(tick span 314 to 342, 26 to 31 airborne frames), CPU p50/p95 1.2 to 1.5 / 1.9 to 5.6 ms, 27 draws, 135,823
triangles, 15,048,363 texture bytes, 0 non-node materials. GPU p50/p95 was 0.412/3.09 ms in one run and
1.4 to 1.6 / 2.6 to 3.0 ms in the others, **above** the 0.45 ms budget. The harness samples `nvidia-smi` clocks
during the run: the graphics clock sat at 210 MHz (idle P-state, max 2160) in every run, because the scene
leaves the GPU almost idle (GPU work about 1.5 ms of a 16.7 ms frame). The attempt 2 numbers of 0.40/0.43 ms
came from runs where other host work probably kept the clock up (`HYPOTHESIS`). The GPU budget was derived for
an RTX 3070 at stock clocks; the revised oracle verifies the reference band and rejects unlocked runs.

The native GPU budget is valid only at the reference clocks in [ADR 0012](../../adr/0012-gpu-time-budgets-at-reference-clocks.md).
The harness reads `nvidia-smi` every 200 ms and checks each timestamp against receipt time (within 1000 ms).
Within the page's wall-clock window, every graphics clock must be 1500–1725 MHz and memory at least 90% of
maximum; gaps between samples and both window edges must be at most 300 ms. Missing or invalid samples fail.
The harness never sets clocks. If Q13 is approved, the user runs `nvidia-smi --lock-gpu-clocks=1725,1725`
and `nvidia-smi --lock-memory-clocks=7001,7001`, then after the runs
`nvidia-smi --reset-gpu-clocks` and `nvidia-smi --reset-memory-clocks`.

## Node materials (T-084)

Every material the loaded `world_1` match creates is a node material with a `three/tsl` colour graph: the terrain
blend (`MeshStandardNodeMaterial`, the bitmap and opacity layers multiplied by baked lumels), the converted glTF bots,
weapon and statics (`convertNodeMaterials`: a node material with `materialColor` and a directional lighting model), the
name-label sprites (`SpriteNodeMaterial`) and the projectile (`MeshBasicNodeMaterial`).
The sky and the river are node materials too (below). `match.materialAudit()` (behind `?debug`) lists every
material in the live scene; `apps/game/e2e/materials.ts` asserts it at tick zero and with a projectile in flight, as
part of `test:e2e` (dev pass) and of `bun test src` (`loaded-world.test.ts`, which needs the dev-only assets and
agent-browser on the path, as `pnpm test` provides).

## Render pipeline (T-091, ADR 0015)

The match frame goes through one `RenderPipeline` (`render-kit/stack/pipeline.ts`, built by `render-kit/stack/render-stack.ts`); nothing calls `renderer.render(scene,
camera)` for it (`pipeline-seams.test.ts` scans for that). With no effect enabled the look is the one the port drew
before; it is unchanged by at most 1 LSB per channel (`work/t-091/`, below).

- **Scene pass.** `pass(scene, camera)` renders into a linear half-float target with the renderer's MSAA and a depth
  texture. Its `updateBeforeType` is `RENDER`, not the default `FRAME`: three.js renders a pass once per animation frame,
  so a readback in the same animation frame would otherwise show the screen's stale scene.
- **Stages.** `render-kit/stack/pipeline-stages.ts` (no three.js import) holds the ordered, toggleable list. Slots run `scene`,
  `volumetrics`, `godrays`, `bloom`, `output`, `display`; inside a slot, in the order added. `scene` and `output` are
  required stages that always run; a disabled stage is left out of the graph. `addStage`, `setStage` and `describe` are
  on the pipeline object, and a change rebuilds `outputNode` and sets `needsUpdate`. No effect stage exists yet.
- **Output.** `OUTPUT_SETTINGS` (`engine/backends/output-settings.ts`) sets `NoToneMapping`, exposure 1, `SRGBColorSpace` and
  `HalfFloatType` on the renderer. On WebGPU the canvas is half-float and kept on the `standard` canvas tone mapping
  ([ADR 0015 amendment](../../adr/0015-renderer-pipeline-seams.md#amendment-2026-12-04-half-float-canvas); the
  preferred 8-bit canvas where the browser refuses `rgba16float`, as Firefox does:
  [fallback](../../adr/0015-renderer-pipeline-seams.md#amendment-2026-12-06-8-bit-canvas-fallback)); on WebGL 2 the
  canvas is always 8-bit. The `output` stage calls `renderOutput` with the same values, with
  `outputColorTransform = false`. Tone mapping is whole-frame in r186 (`Material.toneMapped` is ignored), so a filmic
  operator would also change the sky and the water: it needs its own ADR.
- **Lighting.** `render-kit/stack/scene-lighting.ts` `createSceneLighting(renderer, MATCH_LIGHTING)` owns the mission Sun and ambient;
  water reads its direction, shape materials use its per-vertex directional and ambient terms, and terrain uses the
  decoded mission cache through the lighting seam (`research/world-lighting.md`). To prepare the dev texture, run
  `pnpm --filter @botzin/asset-pack start lighting --input <world_1-cache.ml> --out <repo>/work/converted/data/terrains/world_1_light.webp`.
  The cache must be a local copy under `work/`; the generated lossless texture is never committed.
  `register(root, { cast, receive })` records the terrain, the statics, each bot and each projectile; `setShadows(true)`
  would flip `renderer.shadowMap.enabled`, `sun.castShadow`, the flags and `material.needsUpdate`. It is off, and nothing
  enables it. A mesh added under a registered root later (a weapon) gets its flags on the next `setShadows`.
- **Readback.** The match `readFrame` renders the pipeline into an 8-bit target that is not `SRGBColorSpace` (the
  `output` stage already encodes). The target is device-sized while the scene pass follows the canvas, so above the
  1.75 render DPR cap the pass is stretched to it.
- **Boot check (T-366).** Before anything else, `Game.tsx` runs `engine/engine.ts` `runBootCheck`: a released build
  checks its served `client.json` and its pinned assets index (an error stops the page with an error status), then the
  active-match record decides (versions.md, "Opening the game during a match"). A reload leaves the page; a cleared
  record, an unreadable published list or a match that needs its invite link puts a `versions/notice` on the shell bus,
  which the HUD shows as `[data-testid=versions-notice]` without stopping the page. A development server also checks its
  own assets index (`/__dev/assets/dev/index.json`) at boot like a released one (T-392).
- **Overlays (T-374).** The nameplates, the wind arrow and the radar render only into their own targets, before the
  pipeline's `render`, and show them on the render stack's overlay layers (`render-kit/stack/overlay-layers.ts`,
  bottom first in that order); the `output` stage composites each over the encoded frame (`src + dst * (1 - src.a)`,
  display values) as a texture sample, instead of one extra composite draw each. The match's `readFrame` composites
  the nameplates' layer only, as the read-back always held: the HUD's wind arrow and radar stay out of it. The blend
  in the shader runs on the unquantised frame, where the former composite draws blended over the stored 8-bit values:
  the nameplate glyph edges moved by up to 2 LSB, and the Classic row 1 shot golden was re-blessed for it (owner,
  2026-11-17).
- **Seam.** `window.botzin.match.pipeline()` returns `describe()`: slots and stages (id, slot, enabled, required), the
  scene target (type, colour space, samples, depth), the output settings, whether the fog is installed, and the lighting
  (sun, shadows). `pipelineProbe()` adds an identity `display` stage, toggles it on and off and draws a frame each time.
  `capture(seconds)` draws the latest snapshot at a fixed water clock and returns the pixels.
- **Tests.** `pipeline-stages.test.ts` (order, toggling, errors), `pipeline-seams.test.ts` (source scan: no direct
  render, explicit output settings, one fog formula, one light factory), and `e2e/materials.ts` checks 6 (the live
  `describe()` with every optional stage off, and the probe), run by `loaded-world.test.ts` and `test:e2e`.
- **Look check.** `e2e/readback.ts` (`save`, `compare`, `determinism`) reads the displayed path before and after: the
  baseline is the old renderer's on-screen path through `setOutputRenderTarget` into an 8-bit `NoColorSpace` target,
  the after is `capture` through the pipeline. Two views (a shot in flight at tick 234; tick 0 with the river), 1280 by
  720, DPR 1, manual clock, water clock 12.5. The frame is the third draw of the state: the first draw shows skinned bots
  one animation frame late in both paths. PASS is at most 1 LSB per channel on every pixel, no edge mask.

## Sky and water (T-087)

The match's world materials use a `three/tsl` scene fog node (`render-kit/stack/world-fog.ts`): world_1's 300–500 distance
haze and zero-intensity storm volume. The fog is one model (`createWorldFogModel`): the scene's `fogNode` and the water's
last pass both call its `factor`, and the water blends the model's encoded colour in its own encoded domain. The sky
bans still carry their own per-vertex alpha and do not call `factor` (T-091 left them; ADR 0015, decision 6). The
material audit checks that the other loaded materials receive the scene node; the pure factor test checks the cited curve. See
[`research/sky-water.md`](../../research/sky-water.md) for the binary evidence and remaining visual comparison.

The match draws world_1's `Sky` and `WaterBlock` (`render-kit/world/environment.ts`; parameters, rules and the differences from the
original: [`research/sky-water.md`](../../research/sky-water.md)). Both are `MeshBasicNodeMaterial`s with their own
`three/tsl` graphs, named `sky:box`, `sky:bans` and `water:River` in the scene and in `match.materialAudit()`:

- **Sky.** The viewport clears to the fog colour rounded up to 8 bits (`scene.background`); `sky:box` draws the five textured
  faces of a camera-centred box in one draw (depth test off, rendered first, sides clipped at the lower ban height by a
  uniform); `sky:bans` blends the fog bans over it with a per-vertex alpha. The bans' heights follow the camera's height
  (`skyBans`, pure and tested); world_1 has no cloud layer.
- **Water.** One draw of a 128 by 128 grid over the block (waves in the vertex stage), one fragment graph composing the
  original's six passes (two surface layers, shore, specular, environment, fog) with the depth maps built at load from the
  terrain's own heights (`water-depth.ts`). The environment map is unset, as in the original.
- **Assets.** Dev only, through `/__dev/environment/` (allow-listed in `astro.config.mjs`): `sky_day.json`, `sky_01..05.webp`
  and `water2.webp` from `work/converted`, made by `tooling/asset-pack` from `sky_day.dml` and `water2` ([release asset staging](../release/versions.md#static-release-staging)).
  `DevManifest.environment` says whether they exist; a match without them refuses to start, like a missing terrain.
- **Test.** `e2e/materials.ts` asserts `sky:box`, `sky:bans` and `water:River` each exist once, at tick zero and with a
  projectile in flight, as a node material with a custom TSL colour graph; `loaded-world.test.ts` requires those checks
  to have passed. The water's clock is the animation clock (`frame`'s timestamp), so two draws within one frame agree.
- **Cost.** Three draws and about 33,000 triangles (the water grid) on top of the T-084 scene; `test:perf` static budgets
  still hold (`work/t-087/perf-native.log`).

## Covers

- `apps/game/src/shell/` the shell: store, bus, Solid HUD, viewport
- `apps/game/src/pages/[locale]/index.astro` the game page: the shell's island (T-418)
- `apps/game/upstream/` the `@astrojs/solid-js` 8 and renderer tarballs built from Astro's `main` (ADR 0041)
- `apps/game/bunfig.toml` Solid's compiler for `bun test`, through the shared server preload (T-406, T-412)
- `apps/game/bunfig.dom.toml` the DOM preload for the match HUD containers' tests (T-413)
- `apps/game/src/scenes/match/match-hud-feed.ts` the match feed, which emits the HUD events (T-413)
- `apps/game/src/pages/_page-params.ts` the one read of the page URL into params
- `apps/game/src/pages/_page.ts` the page's capabilities: reload, share a room, write the scene, page hide
- `apps/game/src/scenes/match/hud/world-labels.ts` world-anchored labels (moved by T-388)
- `apps/game/src/scenes/match/sim/sim-wasm.ts` the sim's inputs: the derived documents (T-372)
- `apps/game/src/scenes/match/sim/sim-files.ts` the match's sim-input loading and terrain shape from the derived heights
  (T-372), until the match becomes a scene (T-370)
- `apps/game/astro.config.mjs` the dev-only `/__dev/sim/dev/` route serving the derived documents (T-372)
- `apps/game/src/scenes/match/debug-seam.ts` the seam members the shell's debug handle holds (T-393)
