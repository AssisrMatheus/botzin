# T-406: React removed in favour of Solid 2.0

- **Goal:** G1
- **Agent:** re-architect (Opus, phase worker of T-403)
- **Oracle:** no `react`, `react-dom`, `@astrojs/react` or `@types/react*` in any workspace `package.json`, lockfile
  importer or source import (`git ls-files '*package.json' | xargs grep -lE '"(react|react-dom|@astrojs/react|@types/react[a-z-]*)"'`
  finds nothing, `grep -c react pnpm-lock.yaml` is 0, and a `grep -rnE "from '(react|react-dom)"` over `apps`,
  `packages` and `tooling` finds nothing); `pnpm --filter @botzin/game build` and `pnpm --filter @botzin/game typecheck`
  exit 0; the shell's unit tests pass (`bun test src/shell src/pages` in `apps/game`); `pnpm --filter @botzin/doc-links
start check` passes. Strong for the removal, the build and the markup tests; that the shell behaves the same in a
  browser (mount, events, focus, key handling, the harnesses' DOM) is a `HYPOTHESIS` until T-415 runs e2e and Classic.
- **Attempts:** 1/3
- **Depends on:** T-405

## Objective

The shell's components run on Solid 2.0, ported one to one from React with the same DOM, class names, test ids, data
attributes and `shell.css`, and no React package is left in the repository.

## Done when

- [x] No React package in any workspace `package.json`, the lockfile or a source import (greps above, 2026-11-19)
- [x] `pnpm --filter @botzin/game build` exits 0 (`3 page(s) built`, the bundle holds Solid DOM output)
- [x] `pnpm --filter @botzin/game typecheck` exits 0
- [x] `bun test src/shell src/pages e2e/allocation-profile.test.ts` in `apps/game`: 192 pass, 0 fail
- [x] `pnpm --filter @botzin/doc-links start check`: `PASS ... 0 broken`
- [x] Route recorded in an ADR (ADR 0034, proposed)

## Notes / evidence

- **Integration route (ADR 0034).** `@astrojs/solid-js` 7.1.6 peers `solid-js ^1.9.13`; no `next`/`beta` tag carries
  2.x. Its Solid 2 major (v8, withastro/astro PR 17891, merged 2026-11-18) is in the open release PR 18783, not on npm.
  So Solid 2 is wired through Vite as Solid's own manual setup does (`@solidjs/vite-plugin` 3.0.1 in `astro.config.mjs`
  `vite.plugins`), and the page mounts the shell with `render` from `src/pages/_game-mount.ts`. The follow-up when
  `@astrojs/solid-js` 8 is published is ADR 0034 Decision 7.
- **Versions installed:** `solid-js` 2.0.3, `@solidjs/web` 2.0.3 (dependencies); `@solidjs/vite-plugin` 3.0.1,
  `@solidjs/compiler` 2.0.2 (devDependencies, `apps/game`); `eslint-plugin-solid` 0.20.0 (`packages/eslint-config`).
- **`@ui-sdk/solid`** 0.1.0-beta.13 (T-410) peers `solid-js ^2.0.0`, `@solidjs/web ^2.0.0` and `@ui-sdk/core
^0.1.0-beta.13`: compatible with 2.0.3. `@solidjs/testing-library` for Solid 2 is `next` 1.0.0-rc.2 (peers
  `solid-js >=2.0.0-0`); `latest` 0.8.10 is Solid 1 (for T-412).
- **Docs read:** `docs.solidjs.com/llms.txt`, `llms-small.txt`, `getting-started/manual-setup.md`,
  `migration/from-solid-1.md`, `migration/from-react.md`, `guides/testing.md`, `reference/solid-web/jsx-properties/style.md`,
  `node_modules/solid-js/CHEATSHEET.md`; the Astro v8 sources on `main` (`packages/integrations/solid/src/index.ts`,
  `packages/renderers/solid-js/src/client.ts`).

## Questions

- 2026-11-19, for the owner: INV-STRUCTURE-002 ("Rust, TypeScript, React, Python, or another") and INV-STRUCTURE-005
  ("TypeScript (and React) is only a shell") name React in passing. The rule is unchanged by Solid; only the owner
  edits invariants, so the wording is left as it is.
- 2026-11-19, for the orchestrator: `pnpm add` appended `solid-js`, `@solidjs/web`, `@solidjs/signals` 2.0.3 and
  `@solidjs/compiler` 2.0.2 with its six native packages to `pnpm-workspace.yaml` `minimumReleaseAgeExclude` (younger
  than the release-age policy). That file is outside this phase's write list; review before committing.
- 2026-11-19, for the orchestrator: a follow-up task under T-403 to adopt `@astrojs/solid-js` 8 when it is published
  (ADR 0034 Decision 7); the "RSC-compatible" leaves of T-410 to T-413 need it for server rendering.
- 2026-11-19, for T-412: the Bun preload (`apps/game/test/solid-preload.ts`) compiles for Solid's server build because
  Bun resolves the `node` condition. DOM tests with Testing Library need the browser build and `generate: "dom"` (a
  second preload or conditions), and `packages/ui` will need the same compiler step: a shared tooling package is the
  likely home. A shared tsconfig package for `jsx`/`jsxImportSource` does not exist yet; this phase set them in
  `apps/game/tsconfig.json`, the only Solid workspace.
- 2026-11-19: `src/renderer/renderer-binding.ts` line 1 still says "the engine never reads React" (a comment in the
  renderer, outside this phase's write list).

- 2026-11-19, orchestrator (main loop): the `minimumReleaseAgeExclude` entries were not kept. Solid is pinned at 2.0.1
  and `@solidjs/compiler` at 2.0.1, which the policy admits; typecheck, build and `bun test src/shell src/pages`
  (169 pass) on those. Move to the newest 2.0.x when it is old enough.

- 2026-11-19, owner: "You may use solid .3 from today". Solid 2.0.3 and compiler 2.0.2 restored with their
  `minimumReleaseAgeExclude` entries; typecheck, build and the shell and page tests pass on them.

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-19, re-architect (Opus)

- **Tried:** removed React, `react-dom`, `@astrojs/react` and `@types/react*`; added Solid 2.0.3 through
  `@solidjs/vite-plugin` in Astro's Vite config and a page mount script (ADR 0034); ported `Game`, `Hud`, `PureHud`,
  `use-game-state.ts` (now `bus-signals.ts`: `createBusSignal`, `createBusSignalWhere`, `createEventCount`),
  `ClassicHud`, `PureClassicHud`, `PlayerList`, `CenterPrint`, `Chat`, `gui-text` and the two markup tests
  (`renderToString`); a Bun preload compiling `.tsx` with `@solidjs/compiler`; `@botzin/eslint-config/solid`
  (`eslint-plugin-solid` `v2`); tsconfig `jsx: preserve`, `jsxImportSource: @solidjs/web`; docs (shell, i18n,
  engine-and-scene "The UI boundary", scene-management, file-layout, koota, elm-architecture, state, glossary,
  best practices, AGENTS.md, architecture and spec indexes, ADR 0033 status note).
- **Oracle:** greps, `pnpm --filter @botzin/game build`, `pnpm --filter @botzin/game typecheck`, `bun test src/shell
src/pages e2e/allocation-profile.test.ts`, doc-links check → PASS
- **Output:** `build exit 0`, `typecheck exit 0`, `192 pass 0 fail`, `PASS doc-links check: 4075 citations ... 0 broken`;
  `grep -c react pnpm-lock.yaml` 0. A whole `bun test src` run outside pnpm fails one browser test
  (`src/renderer/loaded-world.test.ts`: `agent-browser` not on `PATH`), which this phase does not run (owner deferral).
- **Behaviour and DOM changes:** the shell's root is `body > div#game > main.stage` instead of
  `body > astro-island > main.stage`; inline style attributes now carry explicit units (`left:0px` where React wrote
  `left:0`); `aria-pressed`/`aria-expanded` written as `"true"`/`"false"` as before. No element, class, test id or data
  attribute changed. The page locale is set by the mount module's first import instead of `before-hydration`.
- **React-only workarounds removed:** `memo` wrappers and the `PlayerList` comparator (a component runs once; the
  player list keeps `clientsSame` as a memo's `equals`); `useCallback`/`useMemo` for stable callbacks (plain functions
  made once); the `clock` node prop of `PureClassicHud` that let a tick re-render only `ClassicClock` (now
  `clockText`, a string: fine-grained bindings update only the clock's text); `LiveField`'s direct `textContent`
  writes (now a signal fed by the live values, whose cached strings leave the text node alone). Kept, because they gate
  per-tick work rather than React renders: `hud-same.ts` (`createBusSignalWhere`), the live text cache, `LiveDigits`'
  constant-string digit writes, the clock's per-second text cache.
- **Learned:** Solid 2 writes style numbers without units and boolean attributes as presence; `createSignal` takes a
  function first argument as a derived signal, so the bus signal boxes its value; a command line containing `${...}`
  is rewritten by the shell hook (write such files with the editor, not a heredoc).
- **Next:** validator pass; T-415 runs e2e and Classic against the Solid shell.

### Closed (orchestrator follow-up pass, 2026-11-20)

- oracle PASS (build, typecheck, tests, doc-links; attempt log above); the validator found no `react` dependency or import left; milestone validation PASS WITH FOLLOW-UPS (Opus re-architect, `work/t-415/validator.md`; run records `work/runs/be417bd-c2481ae1ca1d70db/` and `work/runs/0b0104a-10f7c9561ec2768b/`).
