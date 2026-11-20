# 0033. Localization: Paraglide JS messages compiled by each app, static `/en/` and `/br/` pages, a browser redirect at `/`

- **Status:** Accepted (owner, 2026-11-20: "Move to solid instead of react"); proposed (re-architect, T-405, 2026-11-19); independent review done (T-415 validator, 2026-11-20, `work/t-415/validator.md`: recommends Accept). Decision 3's `before-hydration`
  script amended in part by [0034](0034-solid-2-through-vite.md) (T-406): the shell's mount module imports
  `_page-locale.ts` first; that amendment superseded by [0041](0041-astro-solid-integration-8-from-git.md) (T-418),
  which restores the `before-hydration` script.
- **Date:** 2026-11-19

## Context

- **Owner brief (T-403, 2026-11-19).** English and Brazilian Portuguese are required; every UI component must be
  localized with Paraglide JS (`generaltranslation/paraglide-js`); `/` redirects to the user's language or English,
  `/en` and `/br` exist, and a user who overrides the language or types the other `/[lang]` is not redirected again.
  Packages are "dumb": the consuming app builds what a package needs and never imports a `dist`.
- **Hosting.** The game is a static Astro build for a CDN with no server we operate (INV-PLATFORM-004, `requirements.md`
  goal 5); a release lives at `<client base>/<version>/` (ADR 0032, `astro.config.mjs` `releaseBase`). No request-time
  code exists to read `Accept-Language` or a cookie.
- **Page boundary (owner rule, 2026-11-18).** Only the page reads the URL (`docs/specs/game/shell.md`, "The page URL").
- **The original's languages.** The patch ships `lang/en-us.lng` and `lang/pt-br.lng`; the second is a byte-for-byte
  copy of the first except its `path=` line, and the per-language image folders are identical
  (`vendor/Botzin!!!/Install/patch_install/lang/`, copied to `work/t-005/game/lang/`; `diff`, T-405). The only
  Portuguese in the original's text is two script literals (`script:base/server/game.cs:1309` `"Fim de jogo"`,
  `script:base/client/ui/InfoGui.gui:35` `"Nome do Jogador"`).
- **Paraglide 3.2.2** (`@inlang/paraglide-js`, latest on 2026-11-19): a compiler that turns an inlang project into
  tree-shakable message functions and a runtime; locale "strategies" (`url`, `cookie`, `localStorage`,
  `preferredLanguage`, `globalVariable`, `baseLocale`, custom) decide how the runtime finds the locale. Its monorepo
  guide (`docs/monorepo.md`) recommends that each consuming package compile a shared project, keeping the strategy in
  the app; its SSG guide (`docs/static-site-generation.md`) sets the locale per prerendered page with `setLocale` and
  `getStaticPaths`.

## Decision

1. **Messages in `packages/i18n`, source only.** An inlang project (`project.inlang/settings.json`, base locale `en`,
   locales `en` and `pt-BR`) and `messages/<locale>.json` in the inlang message format. The message-format plugin is a
   local devDependency named by a relative path, so a compile never fetches code. The package compiles nothing.
2. **Each app compiles.** `apps/game/i18n.mjs` holds the compiler options, used by `paraglideVitePlugin` (dev and
   build) and by a cached Turbo `generate` task that `typecheck`, `lint`, `test` and `build` depend on. Output in
   `apps/game/__generated__/paraglide/`, git-ignored. Future UI packages take translated strings from their app's containers
   (Paraglide's "shared UI packages" advice); they do not compile messages.
3. **Strategy `globalVariable`, `baseLocale`.** The runtime reads no URL, cookie or storage. The page sets the locale:
   at build time in the game page's frontmatter, and in the browser in an Astro `before-hydration` script that reads
   the page's own `<html lang>` and runs before any island. _Amended by [0034](0034-solid-2-through-vite.md)
   (T-406):_ the page has no islands, so the browser half runs as `_page-locale.ts`, the first import of the shell's
   mount module, instead of a `before-hydration` script. _Restored by [0041](0041-astro-solid-integration-8-from-git.md)
   (T-418):_ the shell is an island again, and the `before-hydration` script is back.
4. **Static pages per locale.** `src/pages/[locale]/index.astro` with `getStaticPaths` builds `/en/` and `/br/`; one
   table (`_locale.ts` `LOCALE_SEGMENTS`) maps `en` and `pt-BR` to their segments. Astro's `i18n` config names the same
   locales with `prefixDefaultLocale: true` and `redirectToDefaultLocale: false`. The game page sets
   `<base href>` to the build's folder, so `document.baseURI` stays the release folder.
5. **`/` redirects in the browser.** `src/pages/index.astro` runs `location.replace` to the stored choice, else the
   best of `navigator.languages`, else English, keeping the query and the fragment; it lists both languages as links
   for no-script browsers.
6. **The choice is `localStorage['botzin.locale']`,** written by every `/[lang]/` page with its own locale. No
   `/[lang]/` page redirects.

The contract, with the source of every seeded message: `docs/specs/game/i18n.md`.

## Why

- **Paraglide JS over i18next (with `astro-i18next` or a Solid binding).** The owner chose Paraglide; the comparison
  agrees for this project. Paraglide compiles messages to functions, so the bundle carries only the messages a page
  imports and no runtime parser; messages are typed (a missing key or argument fails the typecheck); it has no
  framework binding, which matters because React leaves in T-406 and Solid arrives. i18next ships a runtime and
  resource bundles, types keys only through extra declaration work, and its framework layers (`react-i18next`,
  `solid-i18next`) would have to be swapped with the framework.
- **Astro's built-in i18n alone** (folders per locale, `Astro.currentLocale`, `getRelativeLocaleUrl`) routes pages but
  has no message catalogue; it is used for routing configuration only.
- **A shared compiled package (Paraglide's pattern 2) was rejected:** it puts build output in a package (against the
  "dumb packages" brief) and forces one strategy on every consumer.
- **`url` strategy rejected:** the runtime would read `window.location` itself on every message call, breaking the
  page-boundary rule. **`localStorage` strategy rejected:** two tabs in different languages would read each other's
  choice. **Setting the locale in a page `<script>`** was rejected for a race: module scripts run after parsing, while
  a `client:only` island may load its chunk first; Astro's `before-hydration` script is awaited before every island.
- **Browser redirect over a server redirect:** a static CDN build has no request-time code (INV-PLATFORM-004);
  Astro's `Astro.preferredLocale` exists only for pages rendered on demand. A CDN edge rule could later add a
  server-side `Accept-Language` redirect in front of the same pages without changing them.
- **`localStorage` over a cookie for the choice:** no server reads it; a cookie would ride on every request to the
  origin (assets included) and can interfere with CDN caching rules; the redirect already runs in script.

## Consequences

- Every UI string becomes a message; the HUD components are rebuilt in later phases (T-406, T-413) and call the
  messages then. Until then the messages and runtime exist, the pages are localized (`<html lang>`, title, noscript),
  and the HUD still shows its English literals.
- The game page moved from `/` to `/<segment>/`. Harnesses open `apps/game/e2e/page-url.ts` `GAME_PAGE`. A version
  reload to `<version>/` passes through that folder's redirect, which follows the stored choice.
- Adding a locale means: a messages file, the locale in `settings.json`, its segment in `LOCALE_SEGMENTS` (the
  typecheck fails without it) and in Astro's `i18n.locales`.
- Translating the original's own strings into Portuguese is an owner decision: the original shipped English in both
  language packs (T-405, Questions).
