# 0041. `@astrojs/solid-js` 8 from Astro's `main`: the shell as a server-rendered island

- **Status:** Proposed (re-architect, T-418, 2026-11-20); owner ordered the install from git the same day (T-418
  notes); needs the independent review. Supersedes [0034](0034-solid-2-through-vite.md) Decisions 2 to 4 and its
  Decision 7; restores [0033](0033-paraglide-localization-and-locale-routes.md) Decision 3's `before-hydration` script.
- **Date:** 2026-11-20

## Context

- **ADR 0034** wired Solid 2 through `@solidjs/vite-plugin` in Astro's Vite config, without `ssr`, and mounted the shell
  from a page script (`_game-mount.ts`), because `@astrojs/solid-js` 7 supports Solid 1 only. Its Decision 7 named the
  follow-up: the integration, an island, and the `before-hydration` locale script back (T-418).
- **npm on 2026-11-20.** `npm view @astrojs/solid-js dist-tags`: `latest` 7.1.6, no 8.x tag or prerelease.
  `@astrojs/solid-js-renderer` `latest` 0.1.2, peer `solid-js ^1.9.13` (Solid 1).
- **Astro upstream.** PR 17891 ("Solid 2.0 support", merge commit `6fb274e`, 2026-11-18) is on `main`; the open release
  PR 18783 lists `@astrojs/solid-js@8.0.0` and `@astrojs/solid-js-renderer@0.2.0`, unpublished. On `main`, `HEAD`
  `c302892e4a2434fb4d8e66702576f5406e63d986` (2026-11-20, "Keep rewritten chunk entries out of the default sitemap"):
  - `packages/integrations/solid/package.json`: dependencies `@astrojs/internal-helpers` and
    `@astrojs/solid-js-renderer` as `workspace:^`, `@solidjs/vite-plugin ^3.0.1`, `vite ^8.3.8`; peers
    `solid-js ^2.0.0`, `@solidjs/web ^2.0.0`; dev dependency `astro` `workspace:*`, which packs as `7.4.13`, the
    version installed here. No peer on `astro`. `dist/` is not in git: the package is built (`astro-scripts build` and
    `tsc -b`).
  - `packages/renderers/solid-js/package.json` (the renderer the integration re-exports): still versioned 0.1.2 on
    `main` but peers `solid-js ^2.0.0`, so npm's 0.1.2 is a different, Solid 1 package. Dependencies
    `@astrojs/runtime` `workspace:^` (packs as `^0.1.2`, used for types only) and `vitefu`.
  - The integration calls `@solidjs/vite-plugin`'s `solid()` with `ssr: true`; PR 17891's change to `packages/astro` is
    the `astro add` tsconfig template only (`core/config/tsconfig.ts`), so Astro 7.4.13 needs no update.
- **pkg.pr.new.** `https://pkg.pr.new/withastro/astro/@astrojs/solid-js@<ref>` answers 404 for the commit, `main`, 17891
  and 18783: no preview build of these packages exists.
- **Owner, 2026-11-20 (T-418 notes):** install the integration from withastro/astro `main`, around the release-age
  policy for this one package, pinned to one revision, the exemption recorded here and scoped to it, with a note to move
  to the npm release once it exists.
- **The oracle (T-418)** asks for the built `/en/` and `/br/` pages to carry server-rendered markup of the shell, so
  `client:only` cannot meet it.

## Decision

1. **Install route: tarballs built from one commit, kept in the app.** `apps/game/upstream/` holds
   `astrojs-solid-js-8.0.0-git.c302892.tgz` and `astrojs-solid-js-renderer-0.2.0-git.c302892.tgz`, built from
   withastro/astro `c302892e4a2434fb4d8e66702576f5406e63d986`. `apps/game/package.json` depends on
   `"@astrojs/solid-js": "file:upstream/astrojs-solid-js-8.0.0-git.c302892.tgz"`; `pnpm-workspace.yaml` `overrides`
   points `@astrojs/solid-js-renderer` at the renderer tarball, the only way to reach the unreleased Solid 2 renderer
   (its packed range `^0.2.0-git.c302892` is on no registry). `pnpm-lock.yaml` records each tarball's sha512
   `integrity`, so an install that finds a different file fails. The versions carry `-git.<short sha>` so they can
   never be mistaken for, or resolve to, a published release.
2. **How the tarballs were built** (to repeat it, for this commit or another). Toolchain: Node `>=22.23.4` (Astro's
   `engines`) and pnpm 11.28.11 (Astro's `packageManager`; `corepack enable` picks it inside the clone, or
   `npm install --global pnpm@11.28.11`). Every command below runs unchanged in Windows `cmd.exe`, PowerShell and
   POSIX shells: arguments are double-quoted, no command chains with `&&` or `;`, and each runs from the folder named
   before it. `<sha>` is the full commit, `<short>` its first seven characters.

   From an empty scratch folder (here `work/t-418/astro`, outside the repository's workspaces):

   ```text
   git init
   git remote add origin "https://github.com/withastro/astro.git"
   git fetch --depth 1 origin "<sha>"
   git checkout FETCH_HEAD
   pnpm install --frozen-lockfile --filter "@astrojs/solid-js..." --filter "@astrojs/solid-js-renderer..." --filter "astro-scripts"
   pnpm exec turbo run build --filter="@astrojs/solid-js" --filter="@astrojs/solid-js-renderer"
   ```

   The build runs 14 Turbo tasks (the Astro packages the two reference included). Then set **both** versions before
   packing either package: `pnpm pack` rewrites the integration's `workspace:^` range to the renderer's version at
   that moment, so packing the integration before the renderer's version is set gives
   `"@astrojs/solid-js-renderer": "^0.1.2"` and a different tarball (T-418 validator, `work/t-418/validator.md`).

   ```text
   npm pkg set "version=0.2.0-git.<short>"      (from packages/renderers/solid-js)
   npm pkg set "version=8.0.0-git.<short>"      (from packages/integrations/solid)
   pnpm pack --pack-destination "<repository>/apps/game/upstream"      (from each of the two folders)
   ```

   Each tarball holds `dist/` (JavaScript and declarations), `package.json`, `LICENSE` (MIT) and `README.md`, about 7
   and 8 KB; built from `c302892` they are byte-identical to the committed ones (sha512 `183e0ef1...` integration,
   `2b5badfa...` renderer). A new commit also changes the file names, the `file:` specifier in
   `apps/game/package.json`, the `overrides` entry and `pnpm-lock.yaml` (`pnpm install`).

3. **Release-age policy.** A `file:` tarball has no publish date, so no `minimumReleaseAgeExclude` entry is needed; the
   tarballs' own dependencies (`@astrojs/internal-helpers` 0.13.2, `@astrojs/runtime` 0.1.2, `@solidjs/vite-plugin`
   3.0.1, `vite` 8.3.8, `vitefu` 1.1.3) are the versions already in the lockfile, admitted by the policy as before
   (`pnpm install`: "Lockfile passes supply-chain policies"). The exemption the owner granted is exactly the two
   tarballs and the one `overrides` line.
4. **`integrations: [solid(), pageLocale()]`** in `apps/game/astro.config.mjs`; `@solidjs/vite-plugin` leaves
   `vite.plugins` and the app's direct dependencies (the integration brings it, in `ssr` mode). Supersedes 0034
   Decision 2.
5. **The shell is one island, server-rendered and hydrated:** `src/pages/[locale]/index.astro` renders
   `<div id="game"><Game client:load /></div>`. The page's build renders the shell in the page's locale (stage, canvas, the debug panel, the
   Classic overlays' static text, the match HUD's layer); the browser hydrates it and `Game`'s `onSettled` starts the
   engine as before. `src/pages/_game-mount.ts` is removed. Supersedes 0034 Decision 3.
6. **The page locale is Astro's `before-hydration` script again** (0033 Decision 3 as first written): the
   `pageLocale()` integration injects `import '/src/pages/_page-locale.ts'`, which Astro awaits before any island
   hydrates. Supersedes 0034 Decision 4.
7. **Exit.** When `@astrojs/solid-js` 8 is on npm and admitted by the release-age policy, depend on it by version,
   delete `apps/game/upstream/`, and remove the `overrides` entry; nothing else changes. Until then a newer `main` is
   taken only by rebuilding both tarballs from one new commit (step 2) and updating this ADR's pin.

## Why

- **pnpm git dependency with a subdirectory** (`github:withastro/astro#<sha>&path:packages/integrations/solid`)
  **rejected:** `dist/` is not in git and the package has no `prepare` script, and its `workspace:^` dependencies cannot
  resolve outside Astro's monorepo; pnpm would install a package with no entry point.
- **A pkg.pr.new preview build rejected:** none exists for these packages at any of the commits or pull requests (404).
- **The tarball over an unpacked copy of the packages in the repository:** an unpacked copy is reviewable line by line,
  but the repository's `**/dist/` ignore, ESLint's key-order rules over `package.json` and the format hooks would all
  need exceptions for third-party files; a tarball needs none, and the lockfile pins its hash. The repository already
  keeps fetched third-party archives inside the package that uses them (`packages/fonts/original/*.zip`). These are
  package archives of JavaScript text, not executables, so INV-STRUCTURE-004 (built binaries) does not apply;
  `HYPOTHESIS` for the reviewer to confirm.
- **Vendoring the integration's source as a workspace package rejected:** it would be our code to maintain and lint,
  would need a `@botzin/` name (so every import changes back at the exit), and would build with our tools rather than
  Astro's.
- **Building at install time (a script that clones and builds) rejected:** network and a full Astro install on every
  machine, and slow; not reproducible offline or across Windows, Linux and macOS (INV-PLATFORM-005) without more tooling.
- **`client:only="solid-js"` rejected for now:** it keeps every byte of the shell off the server, which the task's
  oracle rules out; the shell already follows the SSR rules (browser APIs only in `onSettled` and effects), and the
  build proved it renders on the server without error.
- **Hydrating only some leaves (separate islands) rejected for now:** the HUD reads one bus that `Game` creates; split
  islands would each need the bus passed across island boundaries, which Astro serialises as props. One island keeps
  the composition root intact.

## Consequences

- The built `/en/` and `/br/` pages carry the shell's markup in their own language inside `<astro-island ... ssr
client="load">` (for example `<canvas aria-label="Game view">` and `aria-label="Visão do jogo"`); the DOM the
  harnesses read keeps its elements, classes and test ids, and the shell's root is now
  `body > div#game > astro-island > main.stage`: the page keeps 0034's `div#game` around the island, because
  `styles/global.css`'s `legacy-shell` layer selects `#game` and its descendants (no harness selects either wrapper).
- `pnpm --filter @botzin/game test:ssr` builds the app and runs `e2e/ssr-island.ts`, which fails when the built `/en/`
  or `/br/` page lacks the server-rendered island and its shell markup in the page's language: the page-script mount of
  ADR 0034 builds and hydrates without error, so only the static HTML tells the two apart.
- Every module the shell imports now also runs on the server at build time: module scope must stay free of browser
  APIs (`docs/best-practices/solidjs.md`, "SSR, hydration and islands"); a violation fails `astro build`.
- The server render and the first client render must match: state that differs between them is read in `onSettled`
  or an effect, never in a component body.
- `astro build` logs one upstream warning per page: the renderer scopes each render to a Solid request event and reads
  `Astro.request.headers`, which a prerendered page does not have. It is harmless and goes away only upstream.
- Upgrading Astro while on the tarballs needs a check that the renderer contract still matches (`@astrojs/runtime`
  types, `internal-helpers` `reexportRenderer`).
