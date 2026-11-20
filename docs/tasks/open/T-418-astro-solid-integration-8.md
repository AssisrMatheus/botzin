# T-418: Move the game page to `@astrojs/solid-js` 8 when it is published

- **Goal:** G1
- **Agent:** re-architect (writes the ADR that supersedes ADR 0034 Decisions 2 to 4), then re-analyst
- **Oracle:** `pnpm --filter @botzin/game build` exit 0 with `integrations: [solid()]` from `@astrojs/solid-js` 8 and no
  `@solidjs/vite-plugin` entry in `astro.config.mjs` `vite.plugins`; `pnpm --filter @botzin/game test` and
  `pnpm --filter @botzin/storybook test` PASS; the built `/en/` and `/br/` pages contain the server-rendered markup of
  the match HUD's static leaves; then the e2e default suite and Classic on the real GPU (`botzin-orchestrator`,
  suites) PASS
- **Attempts:** 0/3
- **Depends on:** T-415 (parent milestone closed); `@astrojs/solid-js` 8 published on npm and admitted by the
  release-age policy (on 2026-11-19 `latest` is 7.1.6, Solid 1 only)

## Objective

Replace the page-script mount of ADR 0034 with Astro's Solid integration once it supports Solid 2, so leaf components
of `@botzin/ui` render on the server ([ADR 0034](../../adr/0034-solid-2-through-vite.md) Decision 7).

## Done when

- [ ] `@astrojs/solid-js` 8 installed in `apps/game` at the newest version the release-age policy admits
- [ ] ADR 0034 Decisions 2 to 4 superseded by a new ADR: `integrations: [solid()]`, the shell as an island
      (`client:only="solid-js"` or a hydrated leaf), the `before-hydration` locale script back (ADR 0033 Decision 3)
- [ ] `src/pages/_game-mount.ts` removed or reduced to what the integration does not do; `specs/game/shell.md`
      "Solid" and `specs/ui/components.md` "Server rendering and the client-leaf rule" updated
- [ ] Oracle passes

## Notes / evidence

- Write paths: `apps/game/astro.config.mjs`, `apps/game/package.json`, `apps/game/src/pages/`, `pnpm-lock.yaml`,
  `docs/adr/`, `docs/specs/game/shell.md`, `docs/specs/ui/components.md`.
- The components need no change: the integration uses the same `@solidjs/vite-plugin` 3 (ADR 0034 Decision 7).
- Check the integration's peer range (`solid-js ^2`) and its SSR output against `docs/best-practices/solidjs.md`
  "SSR, hydration and islands" before wiring it.

- 2026-11-20, orchestrator: `npm view @astrojs/solid-js dist-tags` still gives `latest` 7.1.6 and no 8.x tag or
  prerelease, so the dependency is unmet and no attempt was made. The task waits on the publication, not on work here.
  Upstream: the change is merged on Astro's `main` (withastro/astro pull request 17891, "Solid 2.0 support,
  @astrojs/solid-js v8", merged 2026-11-18) and not released; a maintainer's last comment says the team has yet to
  decide between a beta and a stable release. Installing it from the git branch or a preview build would go around the
  release-age policy this task's dependency names, so it was not done. Check again: `npm view @astrojs/solid-js
dist-tags`.

- 2026-11-20, owner: install `@astrojs/solid-js` from Astro's `main` branch (git), going around the release-age policy
  for this one package, and do the task now (new ADR, island mount, full suites). The "published on npm" dependency
  and the first Done-when line's "newest version the release-age policy admits" are replaced by: the integration
  installed from withastro/astro `main`, pinned to one revision, the exemption recorded in the new ADR and scoped to
  this one package, and a note to move to the npm release once it exists.

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).
