# 0034. Solid 2 through `@solidjs/vite-plugin` in Astro's Vite config, mounted by a page script, until `@astrojs/solid-js` 8 ships

- **Status:** Accepted (owner, 2026-11-20: "Move to solid instead of react"); proposed (re-architect, T-406, 2026-11-19); independent review done (T-415 validator, 2026-11-20, `work/t-415/validator.md`: recommends Accept). Amends in part ADR 0033
  Decision 3 (how the page locale is set before the shell runs). Decisions 2 to 4 and 7 superseded by
  [0041](0041-astro-solid-integration-8-from-git.md) (T-418, 2026-11-20): `@astrojs/solid-js` 8 from Astro's `main`, the
  shell as a server-rendered island, the `before-hydration` locale script back.
- **Date:** 2026-11-19

## Context

- **Owner brief (T-403, 2026-11-19).** Remove React in favour of Solid 2.0 (`docs.solidjs.com/llms.txt`, the Astro
  Solid integration guide). Owner instruction during T-406: Solid 2.0 is mandatory, never 1.x; Astro uses Vite, so
  follow Solid 2.0's own Vite setup when the Astro integration does not support 2.x (T-403 "Questions").
- **npm on 2026-11-19.** `solid-js` `latest` 2.0.3 and `@solidjs/web` 2.0.3 (Solid 2 moved the web renderer, `render`
  and the JSX types out of `solid-js`). `@astrojs/solid-js` `latest` is 7.1.6, peer `solid-js ^1.9.13`, built on
  `vite-plugin-solid` 2.x and `@astrojs/solid-js-renderer` 0.1.2 (peer `solid-js ^1.9.13`); no `next` or `beta` tag
  carries 2.x. `@solidjs/vite-plugin` 3.0.1 (2026-11-17) is the Solid 2 Vite plugin: peers `vite ^8 || ^9`,
  `solid-js ^2.0.0`, `@solidjs/web ^2.0.0`; it compiles with `@solidjs/compiler` 2.0.2 (native, Oxc).
- **Astro upstream.** withastro/astro PR 17891 ("Solid 2.0 support — @astrojs/solid-js v8") merged 2026-11-18; the
  open release PR 18783 lists `@astrojs/solid-js@8.0.0` (Solid 2 only, compiles through `@solidjs/vite-plugin`, the
  renderer re-exported from `@astrojs/solid-js-renderer`). It is not on npm yet.
- **Solid's own setup** (`docs.solidjs.com/getting-started/manual-setup.md`): install `solid-js`, `@solidjs/web` and
  `@solidjs/vite-plugin`; add `solid()` to Vite's plugins; TypeScript `jsx: "preserve"`, `jsxImportSource:
"@solidjs/web"`; mount with `render(() => <App />, element)`. Outside Vite, `@solidjs/compiler`'s `transform()` is the
  integration point.
- **The page today.** The game page's only content was `<Game client:only="react" />`: nothing of the shell was server
  rendered (WebGPU and the canvas exist only in a browser), and the page locale was set by Astro's `before-hydration`
  script (ADR 0033 Decision 3), which Astro emits only for pages with islands.
- **Later phases.** `@ui-sdk/solid` 0.1.0-beta.13 (T-410) peers `solid-js ^2.0.0` and `@solidjs/web ^2.0.0`; the owner
  reads "RSC-compatible" as server-rendered components hydrated only at the closest leaf (T-403 notes).

## Decision

1. **Solid 2.0.3** (`solid-js`, `@solidjs/web`; `@solidjs/compiler` 2.0.2) is the shell's UI library; React, `react-dom`, `@astrojs/react` and
   `@types/react*` are removed.
2. **Compile through Vite with Solid's own plugin.** `apps/game/astro.config.mjs` adds `@solidjs/vite-plugin` 3.0.1
   (`solid()`, no `ssr`) to `vite.plugins`; client JSX compiles to non-hydratable DOM code. No Astro integration and
   no Astro renderer are registered for Solid.
3. **The page mounts the shell.** `src/pages/[locale]/index.astro` renders `<div id="game">` and loads
   `src/pages/_game-mount.ts` with `<script src>`; the module calls `render(() => createComponent(Game, {}), root)`
   from `@solidjs/web`. Nothing of the shell renders on the server, as with `client:only` before.
4. **The page locale is the mount module's first import** (amends ADR 0033 Decision 3): `_game-mount.ts` imports
   `_page-locale.ts` before anything else, so ES module evaluation order sets the messages' locale before any shell
   module runs. The `before-hydration` integration is removed, because no island exists to trigger it.
5. **Tests compile with Solid's compiler.** (Moved by [ADR 0039](0039-ui-tests-on-bun-with-testing-library.md): the
   plugin now lives in the shared `@botzin/ui-testing` preloads; the rule below is unchanged for `apps/game`.)
   `apps/game/bunfig.toml` preloads `test/solid-preload.ts`, a Bun plugin that
   runs `@solidjs/compiler` `transform()` on `.tsx`/`.jsx` with `generate: "ssr"` and `hydratable: false`: Bun resolves
   the `node` export condition, which is Solid's server build, so markup tests call `renderToString`.
6. **Lint:** `@botzin/eslint-config/solid` applies `eslint-plugin-solid` 0.20.0's `v2` preset to `*.{jsx,tsx}`.
7. **When `@astrojs/solid-js` 8 is published**, the follow-up replaces Decisions 2 to 4 with the integration
   (`integrations: [solid()]`, `<Game client:only="solid-js" />`, the `before-hydration` locale script back); it uses
   the same `@solidjs/vite-plugin` 3, so the components do not change. Server rendering of leaf components (T-410 to
   T-413) waits for it.

## Why

- **`@astrojs/solid-js` 7 rejected:** it peers Solid 1.9 and compiles with `vite-plugin-solid` 2, which emits Solid 1
  code; Solid 1 is excluded by the owner.
- **A local Astro renderer (`addRenderer` with a client entry calling `render`) rejected:** it would keep the
  `<astro-island>` wrapper and `client:only`, but it is glue on Astro's renderer contract that Astro is reshaping on
  `main` (PR 18121 runs Astro as a Vite plugin) and that `@astrojs/solid-js` 8 replaces within days; the owner asked for
  Solid's own Vite setup. Both routes compile with the same plugin, so neither saves work later.
- **Installing `@astrojs/solid-js` from the merged commit (a git or preview URL) rejected:** an unreleased build in the
  lockfile, outside the supply-chain policy that pins published versions.
- **`vite-plugin-solid` 3.0.0-next rejected:** a prerelease shim that only depends on `@solidjs/vite-plugin`
  `^3.0.0-next.27` (last published 2026-08-12).
- **Running `bun test` without a preload rejected:** Bun's transpiler supports React's JSX transforms only; Solid has
  no runtime JSX factory for its web renderer.

## Consequences

- The DOM the harnesses read keeps its elements, classes, test ids, data attributes and `shell.css`; the shell's root
  is now `body > div#game > main.stage` instead of `body > astro-island > main.stage` (no harness or style selects
  either wrapper).
- Inline styles are objects keyed by CSS property names with explicit units; boolean ARIA states are written as the
  strings `"true"` and `"false"`.
- Until `@astrojs/solid-js` 8, no component renders on the server; the follow-up in Decision 7 is T-418.
- `pnpm-workspace.yaml` `minimumReleaseAgeExclude` lists `solid-js`, `@solidjs/web`, `@solidjs/signals` 2.0.3 and
  `@solidjs/compiler` 2.0.2 with its native packages: published 2026-11-19, younger than the release-age policy,
  allowed by the owner the same day.
