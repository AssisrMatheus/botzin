# T-411: Storybook app, a story for every UI element

- **Goal:** G1
- **Agent:** re-architect (Opus; phase worker of T-403)
- **Oracle:** `pnpm --filter @botzin/storybook build` exits 0; its `typecheck` and `lint` pass; its `test` passes,
  including `src/stories/coverage.test.ts`, which enumerates every component `@botzin/ui` exports (TypeScript checker
  over the package's `exports`) against the story files' metas and fails on a missing story; and the story snapshot run
  (`pnpm --filter @botzin/storybook snapshots`, agent-browser on the real GPU, compared with the blessed baselines
  through `tooling/frame-compare`) passes twice in a row on one run-record key with the stories unchanged.
  `pnpm --filter @botzin/doc-links start check` passes.
- **Attempts:** 1/3
- **Depends on:** T-410

## Objective

A Storybook app (`apps/storybook`, `@botzin/storybook`) that shows every component of `@botzin/ui` in CSF Next stories
with docgen controls, autodocs, the components manifest and MCP server for agents, the toolbar globals (theme, preset,
locale, UI scale, team colours), and a story snapshot run with per-adapter baselines that later phases reuse for
regression and for parity with the original.

## Scope

- May write: `apps/storybook` (new); `packages/ui` only for a missing export or a stated bug (each edit listed in the
  Attempt log); `packages/eslint-config` for shared entries; `turbo.json`; `pnpm-lock.yaml`; `AGENTS.md`;
  `docs/specs/ui/`; `docs/adr`; `docs/architecture/workspaces.md`; `docs/glossary.md`; this file; `work/t-411/`.
- Must not touch: `apps/game`, `packages/i18n` messages, `tooling/`, the renderer, the sim.
- No game e2e, Classic or MVP runs (T-403: full suites only in T-415).

## Done when

- [x] `pnpm --filter @botzin/storybook build` exits 0, and `dist/manifests/components.json` has an entry without error
      for each of the 13 story files
- [x] `pnpm --filter @botzin/storybook typecheck` and `lint` pass
- [x] `pnpm --filter @botzin/storybook test` passes; the coverage test covers all 15 exported components
- [x] The snapshot run passes twice in a row on one key (`work/runs/e8e4a8e-bc4d060f0ebaaa80/storybook-snapshots-1`
      and `-2`)
- [x] `pnpm --filter @botzin/doc-links start check` passes

## Notes / evidence

- Versions, the Solid 2 route, the manifest patch, the snapshot route and its alternatives: ADR 0038. Contract and
  conventions: `docs/specs/ui/storybook.md`.
- Storybook docs read as text with `gh api` (main branch, `storybookjs/storybook/docs/`): `ai/setup.mdx`,
  `ai/best-practices.mdx`, `ai/manifests.mdx`, `ai/mcp/overview.mdx`, `writing-stories/typescript.mdx`,
  `api/csf/csf-next.mdx`, `writing-tests/visual-testing.mdx`, `writing-tests/snapshot-testing.mdx`; copies in
  `work/t-411/docs/`. Framework: `solidjs-community/storybook` README, `src/framework/preset.ts` and
  `src/internal/componentManifest/getComponents.ts` on `main` and `next`.
- **Native snapshot route, reported before adopting anything:** Storybook's own visual testing is
  `@chromatic-com/storybook` (Chromatic): cloud, paid beyond a free tier, uploads the stories; out by the owner's rule.
  There is no free, local Storybook image-snapshot package. The nearest free, local options are Vitest's
  `toMatchScreenshot` through `@storybook/addon-vitest` (browser driver: a Vitest browser provider, Playwright or
  WebdriverIO) and `@storybook/test-runner` (Playwright). Neither was adopted (INV-PLATFORM-006, owner note of
  2026-11-19). The fallback, an agent-browser runner in the app with `tooling/frame-compare`, is built.
- **Two bugs in T-410 code found by the stories, fixed in `packages/ui`:**
  1. `packages/ui/src/text/Text.tsx`: `TextProps` intersected the typography `role` with the DOM's ARIA `role`
     attribute type, so only `role="heading"` typechecked; it now omits the ARIA `role` (the component never wrote it
     to the DOM).
  2. `packages/ui/src/styles.css`: `all: revert-layer` directly in `components` rolled back only to
     `components.ui-sdk`, so `web.css` still styled every ui-sdk part in a game root (meter `min-width: 192px`, button
     24 px high instead of 22). The rule now sits in `components.ui-sdk` with one id of specificity; after the fix the
     story preview measures the meter at its 137-unit class and the button at 22 px. The game's built CSS changes the
     same way (ADR 0038 Decision 5; `components.md`, "Styles").
- **Baselines:** 43 stories blessed on `nvidia-ampere` (RTX 3070) in `work/storybook/baselines/nvidia-ampere/`, first
  blessing, viewed before use (`examples-scalecontrolexample--default`, `blocks-display--faces`,
  `blocks-gauge--meter`, `blocks-atlasicon--weapons-atlas`, `blocks-text--roles`).
- Mutation checks: a removed story file and a dropped subcomponent each fail the coverage test; a padding change in the
  Panel story fails the snapshot run for its three stories (92% within).
- Files outside `apps/storybook` and the docs: `packages/ui/src/text/Text.tsx`, `packages/ui/src/styles.css`,
  `pnpm-workspace.yaml` (`allowBuilds: esbuild: false`; `patchedDependencies`), `patches/storybook-solidjs-vite@10.7.4.patch`,
  `pnpm-lock.yaml`. `turbo.json` at the root needed no change (the app's own `turbo.json` adds `generate`).

## Questions

- **For the owner (2026-11-19): Playwright inside Storybook's test addon.** A free, local image snapshot exists only
  through `@storybook/addon-vitest` (Vitest browser mode, `toMatchScreenshot`), which drives the browser with
  Playwright or WebdriverIO. Is that "Storybook's own tooling" under your refined note, or new Playwright automation
  under INV-PLATFORM-006? Until you say, the agent-browser runner is the route.
- **Orchestrator decision, 2026-11-19 (T-414; owner may reverse):** not adopted; the agent-browser runner stays
  (T-403 "Questions", ADR 0038). Baselines and the upstream fix stay open for the owner.
- **For the owner: baselines in git.** Story baselines live under `work/storybook/` (git-ignored), as the game's goldens
  do. Should baselines of stories that show no original art be committed instead (for example
  `apps/storybook/snapshots/<adapter>/`)?
- **For the orchestrator:** offering the `exports` fix upstream to `solidjs-community/storybook` (an issue or PR from
  the owner's account) would let the patch go; agents do not post to outside services.
- **Fonts:** neither app declares `@font-face` for the design system's families yet, so stories (like the game) draw
  with fallback fonts; `ScaleControlExample`'s buttons overflow its panel for that reason. Which phase declares them
  (T-413 or T-414)?

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-19, re-architect (Opus)

- **Tried:** read the Storybook docs the brief lists as text (`gh api`, copies in `work/t-411/docs/`), the framework's
  README and source on `main` and `next`, and odinlite's `apps/ui-stories` and stories spec; checked versions with
  `pnpm view` (all admitted by the release-age policy, no `minimumReleaseAgeExclude` entry). Built `apps/storybook` on
  Storybook 10.6.7 and `storybook-solidjs-vite` 10.7.4 with the Solid 2 plugin in `vite.config.ts`; CSF Next stories for
  all 15 exported components (13 files, 43 stories, autodocs); toolbar globals and the story frame decorator; the app's
  Paraglide compile; placeholder atlases; the coverage test; the agent-browser snapshot runner (`compare`, `bless`,
  `parity`). Patched the framework's manifest resolver for `exports` (`pnpm patch`). Found and fixed two T-410 bugs in
  `packages/ui` (Notes). Blessed the first 43 baselines on the RTX 3070 and viewed them. Wrote ADR 0038, the spec,
  workspace deviation, AGENTS.md rows and notes, two glossary terms. Checked the dev server: `/mcp` answers with the
  docs toolset (`docs-list`, `docs-show`, `docs-show-story`, …) and `/manifests/components.json` serves.
- **Oracle:** `pnpm --filter @botzin/storybook build`, `lint`, `typecheck`, `test`; the snapshot run twice through
  `run-record` (suites `storybook-snapshots-1` and `-2`); `pnpm --filter @botzin/doc-links start check` → PASS
- **Output:** build exit 0, `dist/index.json` 43 stories and 13 docs entries, `dist/manifests/components.json` 13
  entries, none with an error; `✓ No problems in 33 files`; `tsc` exit 0; `41 pass, 0 fail, 3235 expect() calls,
3 files`; key `e8e4a8e-bc4d060f0ebaaa80`: `PASS storybook snapshots: 43/43 stories match their nvidia-ampere
baselines` twice (every story `100.00%` within 4); `PASS doc-links check: 4357 citations in 1004 files, 165 Covers
entries, 0 broken`. Also: `packages/ui` `38 pass`, lint and `tsc` clean; `apps/game` build (3 pages) and `tsc` exit 0
  with the moved revert rule (built CSS: `@layer components.ui-sdk{…:not(#\#){all:revert-layer}}`); `pnpm lint:root`
  `No problems in 828 files`.
- **Learned:** the framework adds `vite-plugin-solid` unless a plugin named `solid` exists, so the plugins must be in
  `vite.config.ts`; its manifest ignores `exports` and needs JSX of the component in the story file; meta `args` read as
  empty to the CSF Next types for ui-sdk Meter props (each Gauge story repeats `value`); the scale layer is an
  inline-size container, so a shrink-wrapped screenshot frame must sit inside it; the backgrounds addon paints after
  the story renders and fades over 0.3 s, so the runner waits for its style and the fade is off; `revert-layer` stops
  at the previous layer, which for a rule directly in `components` is `components.ui-sdk`; heredocs in this shell had
  `${…}` expanded by a hook, so TypeScript with template literals is written with the editor.
- **Next:** independent review of ADR 0038; the owner answers the questions above (Playwright inside Storybook's
  addon, committed baselines); T-412 builds the rendering tests on these stories; T-413 adds the HUD elements' stories
  (`HUD/<Name>`) and blesses their baselines; T-417's reference crops feed `snapshots:parity`.

### Closed (orchestrator follow-up pass, 2026-11-20)

- oracle PASS (`storybook-snapshots` 43/43 twice at `e8e4a8e`; attempt log above); at the milestone's end 75 stories, all blessed (T-415); milestone validation PASS WITH FOLLOW-UPS (Opus re-architect, `work/t-415/validator.md`; run records `work/runs/be417bd-c2481ae1ca1d70db/` and `work/runs/0b0104a-10f7c9561ec2768b/`).
