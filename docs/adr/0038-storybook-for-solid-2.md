# 0038. Storybook 10 with `storybook-solidjs-vite` for the UI stories, CSF Next, a patched manifest resolver, and agent-browser story snapshots

- **Status:** Accepted (owner, 2026-11-20: "Move to solid instead of react"); proposed (re-architect, T-411, 2026-11-19); independent review done (T-415 validator, 2026-11-20, `work/t-415/validator.md`: recommends Accept). Amends ADR 0037 Decision 6(a)
  in its mechanism only (where the rule that reverts ui-sdk's look sits).
- **Date:** 2026-11-19

## Context

- **Owner brief (T-403, 2026-11-19).** Storybook in `./apps` instead of odinlite's Ladle; automatic controls from props
  and docs; the components manifest for AI agents; addons; CSF Next; a story for every UI element; Storybook is not in
  the components package. Visual snapshots (owner notes under T-403 "Questions"): Storybook's own free, local snapshot
  tooling first; agent-browser screenshots compared with `tooling/frame-compare` when the native route is paid,
  cloud-only or unusable here, and always for one-offs and the comparison with the original; no paid service; native
  Storybook tooling only for UI stories, never the game; T-411 reports the native route's package, cost and browser
  driver before adopting it.
- **Versions on 2026-11-19** (`pnpm view`, publish times; the repository's pnpm 12.10.1 release-age policy admits
  everything older than one day). `storybook` `latest` 10.6.7 (2026-11-10), `next` 11.0.0-beta.3 (2026-11-13).
  `storybook-solidjs-vite` `latest` 10.7.4 (2026-10-20): peers `solid-js ^1.8 || ^2.0.0-0`, `@solidjs/web ^2.0.0-0`,
  `storybook ^10`, `vite ^5..^8`, `vite-plugin-solid ^2 || ^3`; it ships a Solid 2 renderer
  (`renderer/solid-next`, chosen from the installed `solid-js` major), a TypeScript LanguageService docgen for controls
  and the components manifest, `defineMain`/`definePreview` for CSF Next, and `createJSXDecorator`. Its `next` tag
  (11.0.0-next-20261117161333, branch `next`, "test against Solid 2.0, @solidjs/vite-plugin 3.0") peers Storybook
  `^11.0.0-beta.3` and `@solidjs/vite-plugin ^3`.
- **The preset (10.7.4, `src/framework/preset.ts`)** adds `vite-plugin-solid` (Solid 1 output) only when no Vite plugin
  named `solid` is present; `@solidjs/vite-plugin` 3.0.1 names its plugin `solid`. Storybook's Vite builder loads the
  project's `vite.config.ts` before framework presets run.
- **Manifest resolution (10.7.4 and `next`, `getComponents.ts`)** finds a package component only at
  `node_modules/<import id>/index.{tsx,ts,jsx,js}`; it ignores `exports`. Every `@botzin/ui/<entry>` maps through
  `exports` to `src/<block>/index.ts`, so every manifest entry failed with "No component file found" (first build,
  `work/t-411/build1.log`), while controls docgen (a Vite plugin on the TypeScript resolver) worked. Components a story
  file names only in `meta.component`, with no JSX of them, also failed; with JSX they resolve.
- **Storybook's docs (main branch, read as text with `gh api`).** `ai/manifests.mdx`, `ai/mcp/overview.mdx`: manifests
  and the MCP server's docs toolset; `@storybook/addon-mcp` serves `/mcp` from the dev server. `api/csf/csf-next.mdx`:
  CSF Next is a preview feature (`defineMain`, `definePreview`, `preview.meta`, `meta.story`). `ai/setup.mdx`: the
  agentic setup prompt is React-only. `writing-tests/visual-testing.mdx`: Storybook's visual tests are
  `@chromatic-com/storybook`, which "will send your stories to the cloud" (Chromatic, a paid service with a free
  tier); `snapshot-testing.mdx`: DOM snapshots through portable stories in Vitest or Jest, no images.
- **Free, local image snapshots near Storybook** are not Storybook's: `@storybook/addon-vitest` runs stories in Vitest
  browser mode, whose `toMatchScreenshot` needs a Playwright or WebdriverIO provider; `@storybook/test-runner` drives
  Playwright. INV-PLATFORM-006 and the owner's first snapshot note forbid new Playwright automation.
- **T-410's revert rule did not work.** `@botzin/ui/styles.css` put `all: revert-layer` directly in `components`;
  `revert-layer` rolls back only its own layer, which for that rule ends at `components.ui-sdk`, so ui-sdk's `web.css`
  still styled every part inside a game root (measured in the story preview: a meter kept `min-width: 192px`, a button
  `height` of 24 px instead of the token's 22).

## Decision

1. **Storybook 10.6.7 with `storybook-solidjs-vite` 10.7.4** in a new app `apps/storybook` (`@botzin/storybook`),
   Solid 2.0.3 through `@solidjs/vite-plugin` 3.0.1 declared in the app's `vite.config.ts` (with Tailwind and Paraglide),
   so the preset never adds `vite-plugin-solid`. Addons: `@storybook/addon-docs` (autodocs from JSDoc),
   `@storybook/addon-a11y` (panel findings), `@storybook/addon-mcp` (the dev server's `/mcp`); backgrounds, viewport,
   controls and toolbar globals are Storybook 10 core. `features.componentsManifest` on. Telemetry, crash reports and
   "what's new" fetches off in `main.ts`; the scripts pass `--disable-telemetry`, `dev` `--no-version-updates`.
2. **Stories are CSF Next** (`preview.meta`, `meta.story`), one file per component in a tree under
   `apps/storybook/src/stories/ui/` that mirrors `packages/ui/src/`, titled `<Group>/<Component>` (`Blocks`, `HUD`,
   `Examples`); each meta has a JSX `render` (the manifest reads props from it). A colocated `bun test` enumerates the
   package's exported components with the TypeScript checker and fails on one without its mirrored story.
3. **The manifest resolver is patched** (`patches/storybook-solidjs-vite@10.7.4.patch`, `pnpm patch`): after the
   `index` lookup, a package subpath resolves through the package's `exports` map (exact keys and one `*` pattern; the
   `import`, then `default`, then `types` condition). The fix is to be offered upstream (T-411 "Questions"); the patch is dropped when a
   release resolves `exports`.
4. **Story snapshots run on agent-browser**, not on Storybook tooling: `src/snapshots/cli.ts` serves the built
   Storybook on loopback, opens each story alone (`iframe.html?id=…`) in one headed, muted real-GPU session at DPR 1,
   screenshots the story frame, and compares it with its baseline through `tooling/frame-compare` (tolerance 4, pass
   99.9%); `bless` is a separate command; `parity` compares one story's component with a reference image by the 95% look
   rule. Baselines are scratch under `work/storybook/baselines/<adapter>/` (git-ignored, per adapter, like the game's
   goldens), so no snapshot, original-derived or not, is committed.
5. **ui-sdk's look is reverted from inside its own layer** (amends ADR 0037 Decision 6(a)): the rule moves into
   `@layer components.ui-sdk`, after `web.css`, with one id of specificity (`:not(#\#)`) so it beats every `web.css`
   selector (classes and attributes only); `revert-layer` then rolls back to Tailwind's base and ui-sdk's behaviour CSS.

## Why

- **Storybook 11 beta with `storybook-solidjs-vite@next` rejected for now:** both are pre-releases (the framework's is a
  branch snapshot), and the stable pair already renders Solid 2.0.3, builds, and generates controls and the manifest
  (with the patch). Moving to 11 is a version bump once 11.0 and the framework's 11 release ship; the stories, already
  CSF Next, do not change.
- **A local thin renderer on `@storybook/builder-vite` rejected:** a released framework supports Solid 2; a local
  renderer would rebuild its docgen and manifest for nothing.
- **Chromatic (`@chromatic-com/storybook`) rejected:** a cloud service, paid beyond its free tier (owner: no paid
  snapshot service), and it uploads the stories, which will show original art (INV-ORIGINALS-005).
- **Vitest browser mode `toMatchScreenshot` through `@storybook/addon-vitest`, and `@storybook/test-runner`, not
  adopted:** they are Vitest's and Playwright's image comparisons, not Storybook's own, and need a Playwright (or
  WebdriverIO) browser provider, which INV-PLATFORM-006 and the owner's first snapshot note rule out for automation the
  project writes. Whether a Storybook addon that drives Playwright internally counts as Storybook's tooling is the
  owner's call (T-411 "Questions"); the agent-browser runner is needed anyway for one-offs and parity. Not adopted
  (orchestrator decision 2026-11-19, T-414, owner may reverse; T-403 "Questions"): the runner is built, free and local, and keeps INV-PLATFORM-006 without a second browser
  driver.
- **Committing story baselines in the app rejected:** image goldens here live under `work/` per adapter (Classic,
  `work/t-091/classic-golden-rtx3070-*`), no image outside `originals/` is committed, and baselines are bound to one
  host's adapter; stories that will show atlas art could never be committed outside `originals/`.
- **Importing components by relative path into `packages/ui/src` (which the unpatched resolver handles) rejected:** the
  manifest would tell agents to import from a path outside the package's contract.
- **Raising the revert rule with `!important` rejected:** an important declaration in `components.ui-sdk` outranks the
  utilities layer, so the recipes' classes would lose to the reverted values.

## Consequences

- T-413 adds a HUD element's story mechanically: `src/stories/ui/<path of the component>.stories.tsx`, title
  `HUD/<Component>`, a meta `render`; the coverage test fails until it exists, and the runner shoots it once blessed.
- First baselines were blessed in T-411 (43 stories, `nvidia-ampere`); changing an existing baseline needs the owner's
  approval. A story whose frame must never be stored takes the `no-snapshot` tag.
- `vite-plugin-solid` 2.11.16 is installed as an auto-installed peer of the framework and never loaded; pnpm reports
  its peer mismatch with Solid 2. `esbuild` (Storybook's) is listed in `allowBuilds` as `false`.
- `@storybook/addon-docs` brings React for Storybook's own docs pages; no component of ours uses it.
- The patch must be re-made (or dropped) on any `storybook-solidjs-vite` upgrade.
- The legacy shell keeps its layer (`legacy-shell`); the revert change applies to every game root in `apps/game` too,
  where ui-sdk parts now measure as the tokens say.
