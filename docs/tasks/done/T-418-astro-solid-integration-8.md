# T-418: Move the game page to `@astrojs/solid-js` 8 when it is published

- **Goal:** G1
- **Agent:** re-architect (writes the ADR that supersedes ADR 0034 Decisions 2 to 4), then re-analyst
- **Oracle:** `pnpm --filter @botzin/game build` exit 0 with `integrations: [solid()]` from `@astrojs/solid-js` 8 and no
  `@solidjs/vite-plugin` entry in `astro.config.mjs` `vite.plugins`; `pnpm --filter @botzin/game test` and
  `pnpm --filter @botzin/storybook test` PASS; the built `/en/` and `/br/` pages contain the server-rendered markup of
  the match HUD's static leaves (`pnpm --filter @botzin/game test:ssr`, clause narrowed in Notes); then the e2e default suite and Classic on the real GPU (`botzin-orchestrator`,
  suites) PASS
- **Attempts:** 1/3
- **Depends on:** T-415 (parent milestone closed); `@astrojs/solid-js` 8 published on npm and admitted by the
  release-age policy (on 2026-11-19 `latest` is 7.1.6, Solid 1 only)

## Objective

Replace the page-script mount of ADR 0034 with Astro's Solid integration once it supports Solid 2, so leaf components
of `@botzin/ui` render on the server ([ADR 0034](../../adr/0034-solid-2-through-vite.md) Decision 7).

## Done when

- [x] `@astrojs/solid-js` 8 installed in `apps/game` at the newest version the release-age policy admits (owner
      2026-11-20: from withastro/astro `main`, pinned to `c302892`, ADR 0041)
- [x] ADR 0034 Decisions 2 to 4 superseded by a new ADR: `integrations: [solid()]`, the shell as an island
      (`client:only="solid-js"` or a hydrated leaf), the `before-hydration` locale script back (ADR 0033 Decision 3)
- [x] `src/pages/_game-mount.ts` removed or reduced to what the integration does not do; `specs/game/shell.md`
      "Solid" and `specs/ui/components.md` "Server rendering and the client-leaf rule" updated
- [x] Oracle passes (allocation check set aside by the owner, see Notes; validator `work/t-418/validator.md`)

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

- 2026-11-20, orchestrator (oracle clause narrowed, validator agreed, `work/t-418/validator.md`): "the server-rendered
  markup of the match HUD's static leaves" means the island's server-rendered shell in each language (the HUD layer,
  the Classic HUD's static leaves such as the wind unit). The eleven match HUD elements mount only during a match, so
  they are not in the static HTML. A re-runnable check on the built `/en/` and `/br/` pages pins it.

- 2026-11-20, orchestrator: the default e2e fails only in `[dev] allocation` (`work/runs/7180a91-13fb19eba7b4a2d8/e2e.log`
  and `7180a91-3dd6917d7555758f/e2e.log`: one FAIL line each, every other check passes), the same on unchanged HEAD
  at the display's 60 Hz (T-426). The owner parked allocation validation on 2026-11-20 ("It's ok if we cant validate
  allocation for now, park it"), so the oracle's e2e clause is met with that check set aside.

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-20, re-architect (Opus)

- **Tried:** ADR 0041. No pkg.pr.new build exists (404 for the commit, `main`, 17891, 18783) and a pnpm git
  subdirectory spec cannot work (`dist/` not in git, `workspace:^` dependencies), so `@astrojs/solid-js` and its Solid 2
  renderer (main's `@astrojs/solid-js-renderer`, unreleased; npm's 0.1.2 is Solid 1) were built from withastro/astro
  `c302892e4a2434fb4d8e66702576f5406e63d986` with Astro's own scripts and packed as `8.0.0-git.c302892` and
  `0.2.0-git.c302892` tarballs in `apps/game/upstream/` (`file:` dependency; renderer through one `overrides` line;
  sha512 in the lockfile). No `minimumReleaseAgeExclude` entry needed: every transitive dependency was already locked.
  Astro stays 7.4.13 (main's packed devDependency is 7.4.13; PR 17891 touched Astro only for the `astro add` tsconfig
  template). `integrations: [solid(), pageLocale()]`, `@solidjs/vite-plugin` out of `vite.plugins` and the app's
  devDependencies, `<div id="game"><Game client:load /></div>` (`#game` kept: `styles/global.css` `legacy-shell`
  selects it), `_game-mount.ts` deleted, `_page-locale.ts` the `before-hydration` script again. Specs and docs:
  `shell.md` "Solid" and Covers, `components.md`, `i18n.md`, `file-layout.md`, `best-practices/solidjs.md`, ADR 0033,
  0034, index.
- **Oracle:** build exit 0 (`work/t-418/build-game.log`); `pnpm --filter @botzin/game test` 2201 + 22 pass, typecheck
  and lint clean (`work/t-418/game-test.log`); `pnpm --filter @botzin/storybook test` 179 pass
  (`work/t-418/storybook-test.log`); SSR markup checks (`work/t-418/ssr-markup.log`): both pages carry
  `<astro-island ... ssr client="load" before-hydration-url=...>` inside `div#game` with `main.stage`, the canvas
  (`aria-label` "Game view" / "Visão do jogo"), `hud-classic`, the wind unit leaf `KM/H`, and the match HUD layer
  (`hud-match-layer`, `match-hud-layer`); doc-links check PASS (0 broken). Suites: Classic 10/10 PASS (`work/runs/7180a91-13fb19eba7b4a2d8/classic.result`); MVP 7/7 PASS
  (`.../mvp.result`); e2e default FAIL on one check of 234, `[dev] allocation: a real-clock match has no unaccepted
allocation site` (`work/runs/7180a91-13fb19eba7b4a2d8/e2e.result`, rerun alone `work/runs/7180a91-3dd6917d7555758f/e2e.result`):
  the window counts 601 frames in 10 s where every earlier pass counted 1201 (the display now gives 60 rAF/s: a blank
  page measured 60.5, `work/t-418/raf.log`), and the unaccepted sites are all `scenes/match` code. The same check on a
  clean `HEAD` worktree without this change fails the same way (601 frames, `work/t-418/e2e-alloc-head.log`), so the
  FAIL is not this task's; the oracle's e2e line is unmet until it runs at 120 Hz or the gate is fixed for 60 Hz.
- **Learned:** "the match HUD's static leaves" is read as the match HUD's layer and the shell's static HUD leaves: the
  eleven `@botzin/ui` HUD elements sit behind `Show when={inMatch()}`, and a static page has no match, so they are not
  in the built HTML (they render on the server in their own tests). `astro build` warns once per page that
  `Astro.request.headers` is unavailable on prerendered pages: the upstream renderer scopes each render to a Solid
  request event; harmless. `pnpm-lock.yaml`'s key in the run records also covers T-423's concurrent edits under
  `packages/i18n/`.
- **Next:** independent validation; owner review of ADR 0041 (in particular the INV-STRUCTURE-004 reading of the
  tarballs). At the npm release: ADR 0041 Decision 7.

### Validation (2026-11-20, Opus re-architect) - FAIL

- **Citations.** Rebuilt both tarballs from withastro/astro `c302892` with ADR 0041 step 2 (pnpm 11.28.11): the
  renderer tarball is byte-identical; the integration tarball is byte-identical once both versions are set before
  packing (packing it first gives `@astrojs/solid-js-renderer` `^0.1.2`). `pnpm install --frozen-lockfile` on a clean
  export: exit 0, supply-chain policies pass. Exemption scope: one `overrides` line and the `file:` dependency, nothing
  else. doc-links: "PASS doc-links check: 4801 citations in 1163 files, 224 Covers entries, 0 broken".
- **Oracle.** Build exit 0 (clean export). `pnpm --filter @botzin/game test` 2201 + 22 pass; `@botzin/storybook test`
  179 pass. Classic `work/runs/457cb3e-478b3aedbf6c5dbc/classic.result` "10/10 rows PASS" (fresh: the 7180a91 records
  predate HEAD). MVP `work/runs/457cb3e-478b3aedbf6c5dbc/mvp.result` "7/7 steps PASS" (nvidia/ampere). e2e default not judged (T-426). Built /en/ and /br/: island `ssr client="load"` in
  `#game`, Classic HUD leaves (radar, wind speed, KM/H), the match HUD layer as an empty div; the eleven match HUD
  elements are absent (behind `inMatch()`). The worker disclosed this; the evidence moved, so the validator agrees to
  the narrowed clause ("shell island server-rendered with the match HUD layer and the Classic HUD's static leaves");
  the orchestrator records the oracle change. /br/ renders Portuguese on the server (`lang="pt-BR"`, "Visão do jogo").
  Hydration on the real GPU (agent-browser, `nvidia/ampere`, dev server): no console warning or error, one
  `main.stage`, status `ready`.
- **Frames.** None compared (no look change); Classic frames judged by its harness.
- **Diff.** INV-STRUCTURE-004: no conflict (npm archives of JavaScript text, not built binaries; owner confirms with
  ADR 0041). ADR 0041 and the three extra docs correct.
- **Verdict.** FAIL. (1) Licence not stated where the files live: add a README/NOTICE in `apps/game/upstream/` (source
  repository and commit, MIT, Astro's copyright, pointer to ADR 0041). (2) Mutation "restore the page-script mount"
  passes build, typecheck, lint and tests (0 `astro-island` in dist): add a re-runnable check that reads the built
  `/en/` and `/br/` HTML and fails without the server-rendered island. (3) ADR 0041 step 2: literal fetch commands,
  "set both versions, then pack", pnpm from Astro's `packageManager` and Node >= 22.23.4, quoting that works in
  cmd.exe. Details: `work/t-418/validator.md`.

#### Attempt 1, validator fixes (2026-11-20, re-architect, same attempt)

- **Tried:** the three gaps of `work/t-418/validator.md`. (1) `apps/game/upstream/README.md`: source repository and
  commit, files, MIT notice with Astro's copyright, rebuild and exit pointers to ADR 0041. (2) A re-runnable check of
  the narrowed oracle clause (Notes, orchestrator 2026-11-20): `apps/game/e2e/ssr-island.ts`, run by
  `pnpm --filter @botzin/game test:ssr` (`astro build`, then the script; Bun, no shell). Per page of `LOCALE_ROUTES`:
  `<html lang>`, one `<astro-island>` with `ssr`, `client="load"` and `before-hydration-url`, inside `div#game`,
  `main.stage`, the canvas label and the booting overlay from the compiled messages in that page's locale, the Classic
  HUD with `KM/H`, the match HUD's layer, and on `/br/` a label that is not the English fallback. (3) ADR 0041
  Decision 2: fetch commands, Node `>=22.23.4` and pnpm 11.28.11, both versions set before packing, double-quoted
  arguments for `cmd.exe`, PowerShell and POSIX shells; Consequences name `test:ssr`.
- **Oracle:** `pnpm --filter @botzin/game test:ssr` → `PASS ssr-island` (`work/t-418/ssr-island.log`). Mutation: the
  page-script mount restored in place (`index.astro` and `_game-mount.ts` as at `HEAD`) →
  `FAIL ssr-island: 20 checks failed` (every island check on both pages); the island put back byte-exact (sha256
  `d78f295c...` before and after) → PASS (`work/t-418/mutation.log`). Lint and typecheck of the new file clean;
  doc-links PASS. No browser suite run (orchestrator: T-426 owns the allocation gate).
- **Next:** the orchestrator adds `test:ssr` to the Oracle line; validator pass on the three fixes.

### Validation, second pass (2026-11-20, Opus re-architect) - PASS on the three gaps

- **(1) Licence.** `apps/game/upstream/README.md`: source repository, full commit `c302892e...`, files and their
  upstream folders, MIT with Astro's notice (Copyright (c) 2021 Fred K. Schott), pointer to ADR 0041 Decisions 2 and 7.
  Closed.
- **(2) Kept check.** `pnpm --filter @botzin/game test:ssr` (from `apps/game`, `astro build` then `e2e/ssr-island.ts`):
  exit 0, `PASS ssr-island`, 12 checks per page (`work/t-418/validate/ssr-pass.log`). Own mutation in place
  (`_game-mount.ts` restored from HEAD, `<div id="game"></div>` plus `<script src="../_game-mount.ts">`, the `Game`
  import removed): exit 1, 20 island checks FAIL on `/en/` and `/br/` (`ssr-mutant.log`). Put back byte-exact
  (`index.astro` sha256 `d78f295c...` before and after, `_game-mount.ts` deleted again), rebuilt: `PASS ssr-island`
  (`ssr-restored.log`). Runs by hand only: not in any Turbo task (`turbo.json`, `apps/game/turbo.json`), not in
  `.claude/hooks/closing-suites.ts` or the orchestrator's `suites.md`; the Oracle line names it. Recommendation, not a
  gap: add it to the closing suites so a regression cannot pass unnoticed. Closed.
- **(3) Recipe.** ADR 0041 Decision 2 now gives the git fetch commands, the toolchain (Node >=22.23.4, pnpm 11.28.11
  through corepack or a global install), "set both versions before packing" with the reason, double-quoted arguments
  and no command chains (works in cmd.exe, PowerShell, POSIX shells), and the two sha512 prefixes. Matches what I ran.
  Closed.
- doc-links: "PASS doc-links check: 4804 citations in 1164 files, 224 Covers entries, 0 broken".
- **Verdict.** PASS on the three gaps; with the first pass (Classic 10/10, MVP 7/7, unit and story tests) the task's
  oracle holds except the default e2e suite, pending T-426.
