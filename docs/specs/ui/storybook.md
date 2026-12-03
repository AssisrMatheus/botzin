# Storybook

> **Status:** Built (T-411). `apps/storybook` (`@botzin/storybook`): Storybook 10.6.7 on `storybook-solidjs-vite`
> 10.7.4 (Solid 2), stories in CSF Next for every component `@botzin/ui` exports, docgen controls and autodocs, the
> components manifest and the MCP server for agents, the toolbar globals, and the agent-browser story snapshot runner
> with per-adapter baselines. Checked by `pnpm --filter @botzin/storybook build`, its `lint`, `typecheck` and `test`
> (the coverage test, the placeholder atlas test, the runner's plan test) and two passing snapshot runs on one key.
> Decision record: [ADR 0038](../../adr/0038-storybook-for-solid-2.md).

How the components of [`components.md`](components.md) are shown, documented for agents and held to their look. The
owner's brief and notes are in T-403 ("Owner brief", "Questions"); the story conventions keep what odinlite's Ladle
gallery proves (`../odinlite-game/docs/specs/game/ui/stories.md`): a story builds its subject from literal args, the
global decorator supplies layout, tokens and locale and nothing else, a forced state uses the component's own
utilities, and story copy is fixture copy.

## Commands

| Command (from the repository root)                                  | Does                                                                        |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `pnpm --filter @botzin/storybook dev`                               | Dev server on `http://127.0.0.1:6006`, the MCP server at `/mcp`             |
| `pnpm --filter @botzin/storybook build`                             | Static Storybook in `apps/storybook/dist/` (with `manifests/`)              |
| `pnpm --filter @botzin/storybook snapshots [--only <text>]`         | Shoots every story of `dist/` and compares it with its baseline             |
| `pnpm --filter @botzin/storybook snapshots:bless [--only <text>]`   | Stores the shots as this adapter's baselines (owner approval to change one) |
| `pnpm --filter @botzin/storybook snapshots:parity <id> <ref.png> …` | Compares one story's component with a reference image (95% rule)            |
| `pnpm --filter @botzin/storybook generate`                          | Compiles `@botzin/i18n` into `__generated__/paraglide/`                     |

The snapshot commands read the built `dist/`: build first. They take `--adapter <key>`, `--swiftshader` and
`--timeout <s>` (default 600). Relative paths resolve from `apps/storybook`.

## How it builds

- **Framework.** `.storybook/main.ts` is `defineMain` with `storybook-solidjs-vite`, the addons `@storybook/addon-docs`,
  `@storybook/addon-a11y` and `@storybook/addon-mcp`, `features.componentsManifest`, and no telemetry, crash reports
  or "what's new" fetches; the scripts add `--disable-telemetry` and `dev` `--no-version-updates`. Backgrounds,
  viewport, controls and globals are Storybook 10 core.
- **Vite.** `vite.config.ts` holds the plugins, which the builder loads before the framework preset: Paraglide
  (`i18n.ts`), `@solidjs/vite-plugin` (Solid 2, ADR 0034) and `@tailwindcss/vite`, and
  `optimizeDeps.exclude: ['@ui-sdk/core']` (ADR 0037). With a plugin named `solid` present, the preset never adds
  `vite-plugin-solid` (Solid 1 output).
- **Styles.** `src/styles/global.css` has the game's global stylesheet's imports in the same order
  ([`components.md`](components.md#the-apps-global-stylesheet)): ui-sdk's three lines, `@botzin/ui/styles.css`, the
  design system, the behaviours, typography and forms; it scans `packages/ui/src` and the stories. The game's
  `legacy-shell` layer is left out. `.storybook/preview-head.html` turns off the backgrounds addon's fade.
- **Packages stay dumb.** The app compiles the packages' source; nothing imports a `dist` or another app.
- **Manifest patch.** `patches/storybook-solidjs-vite@10.7.4.patch` resolves `@botzin/ui/<entry>` through the
  package's `exports` for the manifest (ADR 0038).

## Toolbar globals

`src/preview/globals.ts`, registered in `.storybook/preview.tsx`:

| Global           | Values                              | Effect                                                                            |
| ---------------- | ----------------------------------- | --------------------------------------------------------------------------------- |
| `theme`          | `original`                          | `GameRoot`'s `theme`                                                              |
| `preset`         | `classic`, `modern` (reserved)      | `GameRoot`'s `preset`; `modern` renders as Classic                                |
| `locale`         | `en`, `pt-BR`                       | Paraglide's locale ([Locale](#locale))                                            |
| `scale`          | 0.5 to 2 by 0.25 (`userScaleRange`) | The scale layer's user multiplier on a base of 1                                  |
| `team1`, `team2` | `original`, `blue`, `gold`, `green` | `--game-override-color-team-1`/`-2` (ADR 0036); `original` sets none              |
| `glyphs`         | `original` (default), `vector`      | HUD digits from the original's bitmap fonts ([Original glyphs](#original-glyphs)) |

The initial background is HUD grey (`#6f727e`); black and white are offered. Viewports: the Classic frame (800x600)
and 1280x720.

## Locale

The app compiles `@botzin/i18n` itself (`i18n.ts`, as `apps/game/i18n.mjs`, ADR 0033). `src/preview/locale.ts` holds
the toolbar's locale in a signal and overwrites Paraglide's `getLocale` with it, so a message rendered in a tracking
scope follows the toolbar without a remount; the story frame's `lang` follows too. A component that resolved a
message outside a tracking scope would not switch: that is a component bug.

## The story frame

`src/preview/decorators.tsx`, the one global decorator (`createJSXDecorator`, run once per mount; the globals are a
reactive store), outermost first:

1. the scale layer (`scaleAttrs`, `data-ui-scale-layer`), with the team overrides and `lang`;
2. `MessagesContext` with the compiled messages;
3. `GameRoot` with the toolbar's theme and preset;
4. `div[data-story-frame]`, inline-block, shrink-wrapped to the story: the element a snapshot shows. It sits inside
   the layer, never on it, because the layer is an inline-size container whose width ignores its content.

It holds no data, store or engine. A story that cannot render from literal args has absorbed wiring that belongs in a
container.

## Story files

- **Where.** `apps/storybook/src/stories/ui/` mirrors `packages/ui/src/`: the story of `packages/ui/src/<path>/<Name>.tsx`
  is `src/stories/ui/<path>/<Name>.stories.tsx` (`gauge/Gauge.tsx` → `ui/gauge/Gauge.stories.tsx`). A file that exports
  several components has one story file; the others are `subcomponents`.
- **Title.** `<Group>/<Component>`: `Blocks` for the design system's shared blocks, `HUD` for the match HUD elements
  (T-413), `Lobby` for the pre-match lobby UI ([`pre-match.md`](pre-match.md)), `Examples` for examples. The last segment is the meta's component and the file name.
- **Shape.** CSF Next: `import preview from '#storybook/preview'` (the app's subpath import),
  `const meta = preview.meta({ component, args, argTypes, render, title })`, `export const <State> = meta.story({…})`.
  The meta has a JSX `render` (the manifest reads the component's props from it). Args drive every variant, with
  `argTypes` controls for each variant prop; a story per variant value or state the tokens define, and a gallery
  story (`Row`, `Gallery` from `src/stories/support.tsx`) where a variant has many values (display faces, roles, tones).
- **Docs for agents.** A JSDoc above each story says why one would use what it shows (Storybook's AI best practices);
  the component's JSDoc and prop comments in `@botzin/ui` become its Docs page (autodocs) and manifest entry.
- **Forced states** use the component's own utilities (`hoverPreview` is the class `Button` applies behind `hover:`).
- **Copy** in args is fixture copy; components' own strings come from messages and follow the locale.
- **Original art never appears** in a committed story: icons come from [placeholder atlases](#placeholder-atlases).

Adding a HUD element: write `packages/ui/src/hud/<folder>/<Name>.tsx`, then
`src/stories/ui/hud/<folder>/<Name>.stories.tsx` titled `HUD/<Name>`; the coverage test fails until it exists, then build
and bless its baselines. The eleven of T-413 are there ([`hud.md`](hud.md)); their icons come from the placeholder
atlases through `WithPlaceholderAtlases` (`src/stories/support.tsx`), stories of a moving state (`Running`, `Charging`,
`WeaponName`) are tagged `no-snapshot`, and every state the original was captured in has a story the parity plan
names.

## Placeholder atlases

`src/fixtures/placeholder-atlas.ts` generates each context atlas (`general`, `weapons`) from the design system's specs
(`GAME_ATLASES`, `atlasMemberNames`): every icon the spec names, at its crop size, packed in rows of at most 256 px,
drawn as a filled cell with a frame and a diagonal in a hue from its position, as an SVG `data:` URL with its
manifest. Deterministic and never original art.

Stories draw the original's icons by default (owner, 2026-11-20, T-427, ADR 0043: "atlases should be loaded on
storybook and app, from public/assets"). The preview's loader (`.storybook/preview.tsx`) reads the `ui/atlases` bundle
once, before any story renders, through the assets base (`src/preview/ui-bundle.ts` `loadStoryUiBundle`, the same read
as the glyph atlas below); `storyAtlas('general' | 'weapons')` then gives the bundle's atlas, and the generated
placeholder only when the app's `public/assets/` has no bundle (a fresh checkout, a base that points nowhere). The HUD
stories get them through `AtlasesContext` (`src/stories/support.tsx` `WithPlaceholderAtlases`, now the story atlases),
`AtlasIcon` and `Slot` stories through `storyAtlas`. Snapshot baselines follow the default, so on a host with the folder
they shoot the original's icons; no spec requires placeholder baselines, and a vector/placeholder look stays available
by running without the folder. Re-blessing the changed baselines is the owner's.

## Original glyphs

Stories draw HUD digits from the original's bitmap fonts by default (owner, 2026-11-20, T-427, ADR 0043), from the
released assets in the app's git-ignored `public/assets/`, never from a development route. The fonts are the original's,
shipped under the owners' grant in the `ui/atlases` bundle (ADR 0042); they are never committed ([release asset staging](../release/versions.md#static-release-staging)).

- **Where they come from.** `asset-pack push` copies the `ui/atlases` bundle of a released assets version and a development pointer to it
  (`dev/index.json`) into `apps/storybook/public/assets/`; `.storybook/main.ts` serves the folder at `/assets/` in
  `storybook dev` and copies it into the built Storybook (`staticDirs`, only when the folder exists). The base is
  `PUBLIC_BOTZIN_ASSETS_BASE` (`.env.example`, exposed by `vite.config.ts`), else `assets/` relative to the preview
  page, read at one seam, `src/preview/assets-base.ts` (`storyAssetsBaseOf`, `storyAssetsIndexUrl`): a Storybook opened
  by LAN address reads that address, and pointing the variable at another origin makes the stories read there.
- **The `glyphs` global** (toolbar "Digit glyphs", default `original`). At `original` the stories that offer it
  (`Score`, `RoundTimer`, `GlyphText`'s `OriginalFont`) load their font in a loader (`src/preview/glyph-fonts.ts`
  `digitFontLoader`, the component's `SCORE_DIGIT_FONT`/`ROUND_TIMER_DIGIT_FONT`): `<base>/dev/index.json`, the
  `ui/atlases` manifest it names, then `client/ui/atlas/glyphs.json` (`parseGlyphAtlas`), as a production page reads
  it; the atlas image is decoded before the story renders. At `vector`, or with no folder or a base that points
  nowhere, the story draws vector text.
- **The glyph check** (`pnpm --filter @botzin/storybook test:glyphs [--url <origin>]`, `src/snapshots/glyph-check.ts`,
  pure part `glyphs.ts`) opens `hud-score--totals`, `hud-roundtimer--fifteen` and `blocks-glyphtext--original-font`
  with the default globals in the built Storybook (served on loopback) or a running one (`--url`, `storybook dev` or a
  LAN address) and fails unless each draws `[data-glyphs]` text whose sheet loads; it also opens
  `hud-roundtimer--fifteen`, `hud-score--totals` and `hud-inventory--match-start` and fails when an atlas icon is a
  generated placeholder (`data:`), is not from the `ui/atlases` bundle, or does not load.
- **The parity runner's `--original-glyphs`** opens the story with `globals=glyphs:original` and fails fast (exit 2)
  when the built Storybook holds no glyph atlas under `assets/dev/index.json` (`uiAtlasesManifest`, `plan.ts`): run
  `asset-pack push`, then build Storybook. `HUD_PARITY` sets it for the Score and RoundTimer entries (`glyphs`).
- `compare` and `bless` open stories with the default globals, so on a host with the folder the glyph stories shoot
  the original's digits: their baselines are re-blessed only with the owner. The `Vector`, `PlaceholderFont` and
  `RightJustified` `GlyphText` stories keep their own fonts (none, or a generated 3x5 dot placeholder,
  `src/fixtures/placeholder-glyph-font.ts`).

## Coverage

`src/stories/coverage.test.ts`: the TypeScript checker reads every JavaScript entry of `@botzin/ui`'s `exports` and
lists each exported component (a PascalCase value with a call signature declared in a `.tsx` file). Each must be the
meta component or a subcomponent of its mirrored story file, imported from the entry that exports it. Each story file
must have a `<Group>/<Component>` title, a meta `render` and at least one story, and no story file may mirror a source
file that is gone.

## Story tests

`src/stories/stories.test.tsx` renders every story as a Bun test on the shared DOM preload, with no browser driver:
each must mount inside the story frame, settle its tweens, pass axe and log no warning or error. The rules are in
[UI testing](testing.md#story-tests); `bunfig.toml` names the preload.

## Visual snapshots

The native route was checked first (ADR 0038): Storybook's own visual testing is `@chromatic-com/storybook`, the
Chromatic cloud service (paid beyond a free tier; uploads the stories), so it is out. The free, local image
comparisons near Storybook (`@storybook/addon-vitest` with Vitest's `toMatchScreenshot`, `@storybook/test-runner`) are
Vitest's and Playwright's, and need a Playwright or WebdriverIO browser provider. The route is the runner in
`src/snapshots/` on agent-browser (INV-PLATFORM-006):

- **Serve and shoot** (`cli.ts`, `serve.ts`, `browser.ts`): `dist/` on a free loopback port; one agent-browser session,
  headed on the real GPU with the AGENTS.md "Jobs" flags and sRGB output, muted, never minimized (`--swiftshader`:
  the software adapter on a virtual display); viewport 1280x720 at DPR 1; each story at
  `iframe.html?id=<id>&viewMode=story`, shot once it rendered, the background is painted and fonts are loaded; the
  element is `[data-story-frame]`. A story that throws fails the run.
- **Which stories** (`plan.ts`): every story of `dist/index.json`, minus those tagged `no-snapshot`, filtered by
  `--only`.
- **Baselines** are per adapter, git-ignored scratch like the game's goldens:
  `work/storybook/baselines/<adapter>/<story-id>.png`. The adapter key comes from WebGPU's `requestAdapter()` info
  (`nvidia-ampere`, `swiftshader`) unless `--adapter` names one. A run writes `work/storybook/latest/<adapter>/` (shots
  and frame-compare diffs). No snapshot is committed: stories that will show atlas art could not be stored outside
  `originals/`.
- **Compare**: `tooling/frame-compare compare <shot> <baseline> --tolerance 4 --pass 99.9 --diff <png>`. A missing
  baseline or a size change fails. **Bless** is its own command; changing an existing baseline needs the owner's
  approval (AGENTS.md "Jobs", "GPU").
- **HUD parity plan** (`src/snapshots/hud-parity.ts`, T-413): `HUD_PARITY` names, per HUD story, the design system's
  reference it poses and the masks it needs (every placeholder icon, the world the manifest masks, the part of the box
  a partial bitmap does not cover); a scrim over the world (ChatWindow, GameLeaderboard) poses on the reference as
  backdrop instead (`backdrop`, T-415); `parityArgs` gives the `parity` call. `hud-parity.test.ts` checks every story
  and reference exists and every component has one.
- **Parity** with the original: `parity <story-id> <reference.png> [--mask name=x,y,w,h]... [--backdrop <--variable>] [--original-glyphs]`
  shoots the story's component (`[data-story-frame] > *`) and compares it by the 95% look rule (`--tolerance 24 --pass
95`), writing a side by side image under `work/storybook/parity/<adapter>/`. `--backdrop` first lays the reference
  under the component at its box and makes that CSS colour variable (the scrim) transparent on it, so the original's
  world and scrim are the background and the port's text and frame are compared on them (T-415). The references are the per-component crops of
  `@botzin/design-system/components` (T-409); originals and crops stay under `work/`.
- **Colour path**: the real-GPU session adds `--force-color-profile=srgb` and
  `--disable-features=WaylandWpColorManagerV1,WaylandColorManagement,HDR`, prints `DYNAMIC-RANGE high=<bool>` after
  its `ADAPTER` line and stops with exit 2 when the page reports `(dynamic-range: high)`: such captures come back
  colour-converted (T-415).
- **Output**: one line per story, then a `PASS`/`FAIL storybook snapshots: …` summary line last; exit 0, 1 on a fail, 2
  on a usage or I/O error, 124 on the time limit. Wrap oracle runs in `tooling/run-record`.

## Covers

- `apps/storybook/` the app: Storybook configuration, the preview globals and decorator, stories, placeholder atlases,
  the coverage test, and the snapshot runner
- `apps/storybook/src/preview/glyph-fonts.ts` the original-glyphs loader (T-422, T-427)
- `apps/storybook/src/preview/assets-base.ts` the assets base seam (T-427)
- `apps/storybook/src/snapshots/glyph-check.ts`, `apps/storybook/src/snapshots/glyphs.ts` the glyph check (T-427)
- `apps/storybook/src/fixtures/placeholder-glyph-font.ts` the placeholder bitmap font
