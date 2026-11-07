# 0019. Levers: the three.js r186 Inspector is the only panel; one lever schema per module, one registry, console commands only in debug builds

- **Status:** Proposed (T-124, 2026-11-07). Needs an independent `re-architect` review (`adr/index.md`).
- **Date:** 2026-11-07

## Context

- **Rules.** INV-LEVERS-001: tunable parameters are grouped levers in development and debug builds only, defaults stay
  in source, and a lever never changes what the simulation reads in a networked match. INV-LEVERS-002: agents read,
  set and export levers through console commands, never clicks; commands and panels exist only in a development or
  debug build, and no URL parameter, storage value or console call turns them on in production.
  `architecture/levers.md` gives the contract (schema in source, 4-8 controls per group, ranges with meaning,
  copy-to-source, debug-build gate, agent-readable state, console-driven).
- **Owner rule, 2026-11-07 (T-124 Notes):** prefer the three.js Inspector's own options and settings panels over any
  third party. A third-party tool fills only a gap the Inspector cannot meet, with evidence. This outranks the pmndrs
  preference.
- **What exists.** T-095 attached the r186 `Inspector` to the match renderer (`renderer/dev-inspector.ts`), loaded only
  behind `import.meta.env.DEV` and `?debug&inspector` (`renderer/match-engine.ts:211-222`). It fills eleven Parameters
  groups (render pipeline, tone mapping and output, fog, sky, water, sun and lighting, pixel ratio, camera,
  interpolation, scene layers, simulation read-only) with hand-written proxies and a 100 ms refresh
  (`dev-inspector.ts` `live`, `number`, `flag`, `populate`). `e2e/inspector.ts` `builtInspectorLeaks` greps `dist/`
  for `botzin-dev-inspector` and the Inspector's own strings. Those groups are reachable only by clicking: there is no
  console API for them.
- **The leak.** `shell/Game.tsx:102` sets `window.botzin` whenever the URL has `?debug`, with no build check. The match
  branch is DEV-only, so production gets the demo engine's `backend`, `probe` and `setTime`. The built chunk
  `apps/game/dist/_astro/Game.D36ze21v.js` (built 2026-11-07) contains
  ``o.has(`debug`)&&(window.botzin=`match`in r?{backend:…,match:…,net:…,resources:…}:{…})``. This breaks
  INV-LEVERS-002's "no URL parameter … can turn them on there" as soon as any lever joins that handle. The T-057
  preview (production) e2e pass depends on it today (`e2e/run.ts:92, 296, 307, 332`).
- **ADR 0018 (Proposed)** makes the graphics preset the first variant switcher: `?preset=` and
  `levers.set('graphics.preset', 'modern')` in debug builds, a build-time constant in production, and a later player
  settings screen that "may reuse the lever schema's ranges … but never the lever code" (0018 Decision 1.3).

### The r186 Inspector, inventoried (installed `three@0.186.1`, `apps/game/node_modules/three/examples/jsm/inspector/`)

| Offers                                                                                                                                                                                                                              | Where                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tabs: Parameters, Viewer, Performance, Memory, Timeline, Console, Settings; `addTab` for our own tabs                                                                                                                               | `Inspector.js:36-58, 198`                                                                                                                                    |
| Parameter groups: `inspector.createParameters(name)` → `ParametersGroup` (collapsible; `close`, `name`, `show`, `hide`)                                                                                                             | `Inspector.js:414-422`; `tabs/Parameters.js:7-50, 427-436`                                                                                                   |
| Folders inside a group: `group.addFolder(name)` (nestable)                                                                                                                                                                          | `tabs/Parameters.js:189-197`                                                                                                                                 |
| Controls by `group.add(object, key, ...)`: select (options object or array), slider (`min, max, step`), number box, checkbox, text, button (function); explicit `addColor`                                                          | `tabs/Parameters.js:52-91, 161-401`; `ui/Values.js` `ValueSelect`, `ValueSlider`, `ValueNumber`, `ValueCheckbox`, `ValueString`, `ValueButton`, `ValueColor` |
| Per control: `.name()`, `.info()` tooltip, `.listen()` (pulls `object[key]` every animation frame), `getValue`/`setValue`, `change` events                                                                                          | `tabs/Parameters.js:93-150`; `ui/Values.js:32-48`                                                                                                            |
| Value read/write from code: a control is a view of `object[key]`; writing the object and `listen()` updates the control. `group.objects` keeps `{ object, key, editor }`. There is no lookup by path, no validation, no JSON export | `tabs/Parameters.js:152-158`                                                                                                                                 |
| Colour: an `<input type="color">`, sRGB hex, no alpha, no colour-space choice                                                                                                                                                       | `ui/Values.js:408-499`                                                                                                                                       |
| Persistence: only panel layout, in `localStorage['threejs-inspector']`, wiped on a three.js revision change                                                                                                                         | `Inspector.js:643-681`; `tabs/Settings.js:160`                                                                                                               |
| GPU fit: attaches as `renderer.inspector` to `WebGPURenderer`; Performance, Memory and Timeline sit in the same panel                                                                                                               | `src/renderers/common/Renderer.js:302, 1751, 1934`                                                                                                           |

Missing: curve, cubic-bezier, spring and gradient editors; vector/point pads; alpha or wide-gamut colour; presets,
undo and JSON export; search.

### Fallback candidates (npm registry and GitHub API, read 2026-11-07)

|                | Licence     | Version, released  | Weekly downloads | Stars | Unpacked | Framework                                                      | Grouping                                     | Colour / spring / curve                                          | JSON export            |
| -------------- | ----------- | ------------------ | ---------------- | ----- | -------- | -------------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------- | ---------------------- |
| r186 Inspector | MIT (three) | 0.186.1            | (three)          | —     | 0 added  | vanilla DOM                                                    | groups, folders                              | hex / none / none                                                | none                   |
| Leva           | MIT         | 0.10.1, 2025-10-31 | 1,602,648        | 6,270 | 677 kB   | React 18/19 only (peer)                                        | folders                                      | yes / no / bezier via `@leva-ui/plugin-bezier` 0.10.0            | store API              |
| dialkit        | MIT         | 2.1.0, 2026-10-25  | 285,060          | 1,319 | 8.6 MB   | React, Vue, Svelte, Solid, vanilla; peers `motion`, `motion-v` | folders, `[default, min, max, step?]` tuples | hex/RGB/HSL/OKLCH / spring+easing / curves (README)              | —                      |
| tweakit        | MIT         | 0.7.2, 2026-10-31  | 576              | 1     | 1.6 MB   | dependency-free, ESM only, code-split                          | schema                                       | OKLCH / spring / cubic-bezier, curve (README)                    | copy JSON (README)     |
| Tweakpane      | MIT         | 4.0.5, 2024-11-03  | 375,511          | 4,660 | 448 kB   | vanilla                                                        | folders, tabs                                | yes / no / cubic-bezier via `@tweakpane/plugin-essentials` 0.2.1 | import/export (README) |
| lil-gui        | MIT         | 0.21.0, 2025-10-12 | 411,415          | 1,654 | 226 kB   | vanilla                                                        | folders                                      | hex / no / no                                                    | `save()`/`load()`      |

Sources: `npm view <pkg> version license time peerDependencies dist.unpackedSize readme`,
`api.npmjs.org/downloads/point/last-week/<pkg>`, `gh api repos/<owner>/<repo>`. Feature cells marked README are
README claims, not tested here. None of them is WebGPU-specific: they are DOM panels, as the Inspector is, but only
the Inspector shares the renderer and its profiler.

## Decision

### 1. The Inspector alone; no third-party panel now

Every lever group is a Parameters group (folders for sub-groups) in the r186 Inspector, already loaded in dev by
T-095. No third-party panel is added. The gaps above are closed this way:

| Gap                                                   | Closed by                                                                                                                                 |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Read, set, validate, export by path; console commands | our lever registry (Decision 3). No panel library can meet INV-LEVERS-002 for us: the console API has to be ours whichever panel draws it |
| Vectors and points                                    | a folder of sliders, one per axis                                                                                                         |
| Colour space                                          | the registry stores sRGB hex and converts at the binding (today's `inspector-colour.ts`); no current lever needs alpha                    |
| Spring and easing                                     | a spring is two or three numbers (stiffness, damping, mass or duration, bounce): sliders. No module has an easing curve today             |
| Curves, gradients                                     | **not needed yet.** Trigger below                                                                                                         |

**Trigger for a fallback.** The first lever whose value is a curve with three or more control points, a gradient or
a cubic-bezier (a particle ramp, a colour-grading curve, a HUD easing). In that order: (a) a custom `Value` control
inside the Inspector row (`Item` accepts any element, `tabs/Parameters.js:313-315`), if it fits in about 150 lines;
(b) Tweakpane 4 with `@tweakpane/plugin-essentials`, mounted in an Inspector tab through `addTab`, dev-only and
code-split like the rest. Its new ADR cites the lever that needed it.

Rejected:

- **Leva:** React-only. It would split the levers into a second panel beside the Inspector, outside the profiler, and
  reaches a bezier only through a plugin. Its pmndrs lineage does not outrank the owner rule.
- **dialkit:** its spring and easing editors are its strength, but no lever needs them yet. 8.6 MB unpacked with a
  `motion` peer, and a second panel.
- **tweakit:** closest to our contract (tuples, copy-JSON, code-split, curve editors), but one star and 576 downloads
  a week, at 0.x. Adoption risk is too high for a tool we cannot replace cheaply.
- **lil-gui:** the same control set the Inspector has, so it closes no gap.
- **Tweakpane as the main panel:** no gap justifies it today. It stays the named fallback for curves.

The Inspector is an `examples/jsm` add-on, not a semver API, and T-095 already patches its private
`settings._loadExtension` (`dev-inspector.ts`). One adapter file therefore talks to it (Decision 2.4), and the T-095
browser oracle plus the follow-up oracle catch a break on each three.js upgrade.

### 2. The lever schema: declared beside its module, defaults are the source values

1. **Declaration.** Each module that owns tunable values declares one group in a sibling file
   `<module>.levers.ts`, as plain data with no functions and no three.js import:

   ```ts
   export const fogLevers = defineLevers(
     'fog',
     {
       density: [0.004, 0, 0.02, 0.0005], // [default, min, max, step]
       colour: { colour: '#9fb4c7' }, // sRGB hex; the binding converts
       enabled: true, // checkbox
       model: { options: ['torque', 'exp2'], value: 'torque', apply: 'rebuild' } // variant switcher
     },
     { scope: 'presentation' }
   );
   ```

   Kinds: number tuple, boolean, colour, select (options, the variant switcher), readout (read-only, for simulation
   state shown beside levers). Each lever may set `apply: 'live' | 'rebuild' | 'restart'` (default `live`;
   `rebuild` is ADR 0018 Decision 1.4's frame-boundary class; `restart` applies at the next local match start). A
   group has 4-8 levers; more goes into a `group.sub` folder or a second group.

2. **Defaults are the code.** The module reads its defaults from that declaration (`fogLevers.defaults.density`), so
   there is one value in source. A value recovered from the original keeps a `cite` string in the declaration, and
   a pure test fails when a cited default has no citation (ADR 0018's rule for `classic.json`, applied to every
   evidence-backed lever).
3. **Where the code lives.** A new workspace `packages/levers` (TypeScript, shell code under INV-STRUCTURE-005: it
   configures the renderer and the DOM UI and owns no game rule). It has two entry points:
   - `@botzin/levers/schema`: `defineLevers`, the types and `defaults`. Pure data, allowed in production (ADR 0018's
     Custom screen may read the ranges).
   - `@botzin/levers/registry`: the registry, validation, `toJSON`, `diff`, URL parsing and subscriptions. Debug
     only, never imported statically by app code.

   Both run under Bun tests with no GPU.

4. **The panel is a view.** `apps/game/src/debug/lever-panel.ts` (the one Inspector adapter) turns each registered
   group into `createParameters(group)`, each lever into a control over a proxy whose setter calls the registry
   (the spike's pattern), and calls `.listen()` so a console `set` shows in the panel. Each group gets a
   "copy JSON" button (`addButton`, `tabs/Parameters.js:357`) that copies that group's `diff()`. The T-095 groups in
   `dev-inspector.ts` move into `*.levers.ts` declarations over time. Until they do, they stay as they are, with no
   console access.
5. **Binding.** The schema holds no targets. The module's debug-only code binds them:
   `registry.bind(fogLevers, { density: { read, write } })`, called from the same `import.meta.env`-gated dynamic
   import that loads the panel (today's `InspectorTargets` pattern).

### 3. Agent access: `window.botzin.levers`, URL parameters, copy-to-source

Behind the debug-build gate (Decision 4) and `?debug`:

| Command                   | Returns                                                                                                                                                                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `levers.list(group?)`     | `[{ path, kind, value, default, min, max, step \| options, apply, scope, cite?, source }]`; `source` is the declaring file, so an agent knows where to write a value back                                                                                                                              |
| `levers.get(path)`        | the value, or `undefined` for an unknown path                                                                                                                                                                                                                                                          |
| `levers.set(path, value)` | `Promise<{ ok } \| { error }>`. It never throws across `eval`. A value outside its range, an unknown path or a wrong type is refused and nothing is written. It resolves after the frame that shows the value (`live`: the next frame; `rebuild`: after the swap), so a screenshot taken next shows it |
| `levers.setMany(record)`  | the same, all or nothing: validate every entry, then apply in slot order as one transaction (ADR 0018 Decision 1.4)                                                                                                                                                                                    |
| `levers.toJSON()`         | `{ group: { lever: value } }`, every lever                                                                                                                                                                                                                                                             |
| `levers.diff()`           | `{ 'group.lever': value }`, only the values that differ from source; this is the copy-to-source payload                                                                                                                                                                                                |
| `levers.reset(path?)`     | back to the source defaults                                                                                                                                                                                                                                                                            |

- **URL.** `?levers=<encodeURIComponent(JSON of diff())>` applies a diff at load, so a URL reproduces a lever state.
  Variant switchers are levers of kind select. ADR 0018's `?preset=classic|modern|custom` stays as the named alias
  for `graphics.preset`. An unknown path or a bad value logs one warning and is ignored (`shell.md`, "Debug flags",
  the `?camera=` rule). Both parameters are read only inside the debug-build gate. A production build never parses
  them.
- **Copy to source.** An agent reads `diff()` through `agent-browser eval`, finds each path's `source` in `list()`,
  and edits that declaration's default. The edit is a normal code change with tests. A Classic or cited value
  changes only with a new citation (INV-LEVERS-001; ADR 0018 Decision 3). The panel and the registry never persist
  values: no `localStorage`, no file writes. The Inspector's own `localStorage` holds layout only.
- **Spike (T-124, 2026-11-07): PASS.** `work/t-124/levers-spike.js`, injected with `agent-browser eval` into the dev
  app at `?match&debug&inspector&clock=manual`, with no app-code change. It reached the app's Inspector through Vite's
  pre-bundled module, built `camera.fov`, `lighting.ambientIntensity`, `lighting.sunIntensity` and `output.exposure`
  from `[default, min, max, step]` tuples, drew them as Inspector groups and drove them only through `eval`. Results
  are in `work/t-124/result.txt`, from the driver `work/t-124/spike.ts`, run with
  `flock work/.e2e.lock bun work/t-124/spike.ts`. `toJSON` read every lever. `set('camera.fov', 60)` changed the
  camera, and the Inspector slider showed 60 a frame later (`.listen()`). `setMany` applied two values, and
  `diff()` listed exactly the changed ones. An out-of-range `set` and a `setMany` with one bad entry were refused
  with nothing written. `reset()` emptied `diff()`. The page logged no errors. The screenshot is
  `work/t-124/after-set.png`.

### 4. Gates: a debug build, never a URL flag alone

1. **One constant.** `apps/game/src/debug/debug-build.ts`:
   `export const DEBUG_BUILD = import.meta.env.DEV || import.meta.env.MODE === 'debug';`. A debug build is
   `astro build --mode debug` (Astro's `--mode` flag, `astro build --help`) into its own output directory. Vite
   replaces `import.meta.env.MODE` statically, so in `production` mode the condition folds to `false` and the
   minifier drops the branch and its dynamic imports (`HYPOTHESIS` until the follow-up's oracle shows it).
   **Everything** debug sits behind `DEBUG_BUILD && params.has('debug')`: the `window.botzin` handle (match seams,
   `probe`, `setTime`, `resources`), the lever registry, the panel and the URL parameters. The original-asset match
   path keeps its stricter `import.meta.env.DEV` gate. A debug build still holds no original asset
   (INV-ORIGINALS-002).
2. **Code-splitting.** The registry, the panel adapter, the bindings and `three/addons/inspector/*` are reached only
   through `await import()` inside that branch. Only `@botzin/levers/schema` data may appear in production.
3. **The check that proves it** (follow-up L1's oracle): `pnpm --filter @botzin/game build` (production), then a
   Bun test greps every `.js`/`.html`/`.css` under `dist/` for the marker strings `botzin-levers-registry` (a string
   constant only the registry module holds), `botzin-dev-inspector`, `threejs-inspector`, `window.botzin` and
   `botzin.levers`. It extends `builtInspectorLeaks` (`e2e/inspector.ts:95`). PASS needs zero hits, plus a positive
   control: the same grep on the `--mode debug` output finds the registry marker. A browser check on the
   production preview at `?debug&levers=…` reads `typeof window.botzin === 'undefined'`.
4. **The `Game.tsx` fix is follow-up L0** (below). It also moves the T-057 preview checks that use
   `window.botzin.probe/setTime/backend` to a `--mode debug` build. The production preview keeps only checks that
   need no handle (backend from the HUD's status text, the bundle grep, `?match` ignored).

### 5. Boundaries

- **Presentation levers** (`scope: 'presentation'`, the default): renderer, presets, camera, HUD, audio,
  performance. They apply at once (`live` or `rebuild`), are safe during a networked match because the simulation
  never reads them (ADR 0018 Decision 1.4), and are the only scope the registry offers when the match transport is
  not local.
- **Simulation-content levers** (`scope: 'content'`: weapon, physics, ballistics values from `game-schema` content).
  The registry exposes them only when the match is a local debug match (no peer, no relay: the loopback transport).
  They are always `apply: 'restart'`: the changed content JSON goes to the Rust simulation through the WASM bridge at
  the next local match start, never mid-match. Determinism and replays then stay valid for the content they ran
  with. In any networked match, `set` on a content path returns `{ error }`, and `list()` omits them. ADR 0020's start
  record hashes the content anyway (D3.1), so a changed content set cannot pass as the real one. Ported values keep
  the original's evidence as their defaults.
- **GPU resources** (MEMORY rules, `best-practices/threejs.md` "Memory leaks and object pools" 1-3). A `live` lever
  writes a uniform or a property and creates nothing. A lever that creates or resizes GPU resources (a render-target
  size, MSAA samples, shadow-map size, a stage on or off) must be `apply: 'rebuild'`. The feature module that owns
  those resources builds the new ones, swaps them at a frame boundary and disposes the old ones, in ADR 0018
  Decision 5's order. The lever itself owns nothing. A contract test per `rebuild` lever reads `renderer.info.memory`
  (`window.botzin.resources()`) before, after N toggles and after a reset, and asserts it returns to the start value.
- **Performance levers** sit in the same Inspector as the Performance and Memory tabs, so a change and its cost are
  read together (`architecture/levers.md`).

### 6. Coexistence with the Inspector (T-095) and the graphics presets (ADR 0018)

- **Inspector.** Levers are Inspector Parameters groups named by module. T-095's hand-written groups migrate into
  `*.levers.ts` declarations group by group (follow-ups L2-L4), so each gains console access. Viewer, Performance,
  Timeline, Memory and the TSL Graph and Color Grading extensions stay as T-095 left them. `?inspector` keeps
  opening the panel. `?debug` alone, in a debug build, gives the console API without the panel, so headless agent
  runs do not pay for the panel's DOM.
- **Presets.** `graphics.preset` is a select lever whose `apply` is `rebuild`, and the preset system owns the swap
  (ADR 0018 Decision 1.4). A preset's feature fields are levers in `graphics.<feature>` groups whose schema ranges
  equal the preset JSON Schema's ranges. A follow-up test asserts the two agree, so neither drifts.
- **Custom, later, for players** (ADR 0018 Decision 1.3). The settings screen imports `@botzin/levers/schema` only,
  to read the allowed ranges and options, and stores a Custom preset (a `base` plus overrides) through the preset
  validator. It never imports the registry, the panel or `window.botzin`. The production bundle grep (Decision 4.3)
  enforces this, because the registry marker would appear. That is a product setting, not a lever, so
  INV-LEVERS-002 is untouched.

### 7. Follow-up tasks (proposals; the orchestrator creates the files)

| Id  | Task                                                                                                                                                                                                                                        | Oracle                                                                                                                                                                                                                                                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L0  | Gate `window.botzin` behind `DEBUG_BUILD && ?debug` (`Game.tsx:102`); add `debug-build.ts` and a `build:debug` script (`astro build --mode debug --outDir dist-debug`); move T-057's preview checks that need the handle to the debug build | Production `dist/` grep finds no `window.botzin`/`botzin.levers`; production preview at `?debug` evaluates `typeof window.botzin === 'undefined'`; `dist-debug/` preview at `?debug` exposes `backend`; `test:e2e` preview and dev passes PASS                                          |
| L1  | `packages/levers` (`schema` and `registry` entry points), `apps/game/src/debug/lever-panel.ts` adapter, `window.botzin.levers`, `?levers=` parsing; port the spike's checks to `e2e/levers.ts`                                              | Bun unit tests (range, type, all-or-nothing `setMany`, `diff` and `reset`, URL round trip `diff` → `?levers=` → `diff`); e2e by `eval` only: set, panel shows value, setMany, refused out-of-range, reset; the Decision 4.3 bundle grep with its positive control; task-completion line |
| L2  | Renderer groups for Classic: `fog`, `sky`, `lighting` (sun, ambient, lightmap), `output` (exposure, tone mapping), migrated from `dev-inspector.ts` into `*.levers.ts` with cited defaults                                                  | Every Classic default equals the value before migration (pure test against `classic.json` and the current constants); each lever's `set` changes a T-091 readback pixel and `reset` restores it within 1 LSB; every cited default has a non-empty `cite`                                |
| L3  | `camera` group (FOV, follow offset, distance, pitch, freeze)                                                                                                                                                                                | `set` then `window.botzin.match.cameraState()` reflects each value; `reset` restores the source defaults; the FOV default cites T-087 (90° horizontal, `research/bot-weapon-rendering.md`) or is labelled `HYPOTHESIS`; the e2e uses `eval` only                                        |
| L4  | `hud` group (HUD scale, frame Classic/Modern once ADR 0018's frames land, nameplate offsets)                                                                                                                                                | `set('hud.scale', x)` changes the HUD root's computed `zoom` per `hud-scale.ts`'s rule; Classic frame rects unchanged at defaults (ADR 0018 Decision 4 oracle)                                                                                                                          |
| L5  | `graphics.preset` variant switcher over ADR 0018 (when T-120's work lands)                                                                                                                                                                  | `?preset=` and `levers.set('graphics.preset', …)` give the same `pipeline.describe()`; the memory check returns to baseline after Classic → Modern → Classic; production grep clean                                                                                                     |

## Why

| Option                                                                 | Verdict                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **A. Inspector panels plus our own registry and console API** (chosen) | Follows the owner rule. Adds no dependency and is already in dev. It shares the renderer, so each value sits beside its GPU cost. The spike shows console-driven levers and the panel staying in sync with no app change |
| B. Leva                                                                | Rejected: React-only, a second panel, no gap closed (Decision 1)                                                                                                                                                         |
| C. dialkit or tweakit for their spring and curve editors               | Rejected now: no lever needs them. dialkit is heavy and tweakit barely adopted. Revisit only at the named trigger                                                                                                        |
| D. Tweakpane or lil-gui as the main panel                              | Rejected: the same controls as the Inspector, and a second panel. Tweakpane stays the curve fallback                                                                                                                     |
| E. Panel-only levers, no console API (the T-095 state)                 | Rejected: INV-LEVERS-002 forbids driving them by clicks                                                                                                                                                                  |
| F. Levers persisted in `localStorage`                                  | Rejected: the source must stay the single source of truth (INV-LEVERS-001; `architecture/levers.md` contract 4)                                                                                                          |
| G. Gate on `?debug` alone                                              | Rejected: INV-LEVERS-002, and the `Game.tsx` leak shows the failure                                                                                                                                                      |

## Consequences

- **Easier.** A tunable value is one line in a `*.levers.ts` file and a binding, and it gets a panel control, a
  console path, a URL form and a JSON export together. Agents can sweep a value with `setMany` and screenshots.
- **Harder.** The Inspector is not a stable API. The adapter and its e2e must be re-checked on every three.js upgrade
  (`examples/jsm` may change between revisions, as the `localStorage` wipe on revision change already shows,
  `Inspector.js:646-652`). Every debug seam now needs a debug build in CI as well as the production build.
- **To keep true.** No static import of `@botzin/levers/registry`, `lever-panel.ts` or `three/addons/inspector/*`
  from production code paths; the bundle grep enforces it. Content-scope levers only in a local match, only at match
  start. `rebuild` levers own nothing and leave memory at baseline. Defaults live only in source.
- **Open.** Whether `astro build --mode debug` folds `MODE === 'debug'` out of production bundles (`HYPOTHESIS`; L0's
  grep decides). If it does not, use a Vite `define` constant instead, with the same oracle.
