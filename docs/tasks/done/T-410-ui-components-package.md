# T-410: UI components package (pure components; ui-sdk, Tailwind, cva)

- **Goal:** G1
- **Agent:** re-architect (Opus, phase worker of T-403)
- **Oracle:** `bun test`, `lint` and `typecheck` in `packages/ui` pass, and `pnpm --filter @botzin/game build` and
  `pnpm --filter @botzin/game typecheck` pass with the package and the global stylesheet wired in
  ([`../../architecture/validation.md`](../../architecture/validation.md)); plus `pnpm --filter @botzin/doc-links start
check`
- **Attempts:** 1/3
- **Depends on:** T-409
- **Parent:** T-403

## Objective

A UI-components-only package, `packages/ui` (`@botzin/ui`), of pure Solid 2 components on ui-sdk and `cva@beta`, styled
only by the `game` tokens, with the design system's shared building blocks and one example, and the app's global
stylesheet (Tailwind, ui-sdk, tokens, behaviours) wired into `apps/game` without changing the legacy HUD. The eleven HUD
elements are T-413's.

## Done when

- [x] `@ui-sdk/solid` and `@ui-sdk/core` installed with pnpm in the workspaces that import them, at the newest version
      the release-age policy admits; no `minimumReleaseAgeExclude` entry added
- [x] The `ui-sdk` skill installed in `.agents/skills/ui-sdk` with its `.claude/skills` symlink; AGENTS.md carries the
      owner's ui-sdk note and the skill in the skills list
- [x] `apps/game`: `@tailwindcss/vite`, `optimizeDeps: { exclude: ['@ui-sdk/core'] }`, a global stylesheet that starts
      with ui-sdk's three lines and adds the design system, the behaviours CSS, typography and forms
- [x] The package: per-block entries, `sideEffects` CSS only, named exports; ui-sdk where it has the primitive, cva
      otherwise (one cva configuration with tailwind-merge and cva's clsx); `preset` and `theme` variants; tokens only
- [x] Shared blocks with their token states: GameRoot, Panel, Bar, Display, Trough, Frame, Slot, Divider, Gauge (track
      and fill), Button, Text, AtlasIcon; one example composed from them
- [x] Localization path decided and documented (message context with typed keys, overrides as props); animation through
      one anime.js tween helper, clamped between states, cancelled on disposal
- [x] Tailwind's base styles and ui-sdk's default look kept off the legacy shell and the canvas, checked in the built CSS
- [x] Colocated bun tests for the logic (variant maps, class merging, tween maths, message resolution) pass
- [x] `docs/specs/ui/components.md` with `## Covers`, ADR 0037, glossary terms
- [x] Oracle commands pass (Attempt log, attempt 1)

## Notes / evidence

- Reading done before design: `node_modules/@ui-sdk/solid/docs/llms.txt` (beta.10), `rendering.md`, `core.md` by
  heading ("Style a Component", "Render a Primitive", "Build a Component"), the component pages for Button, Separator,
  Meter, Label; ui-sdk.dev `/docs/core.md` and `/docs/solid.md` (same text as the shipped docs);
  `vercel-labs/ui` `apps/docs/app/sink/` (`sink.tsx`, `tiles/motion.tsx`, `tiles/motion.css`: ui-sdk parts and core
  behaviours styled with plain classes and data attributes); `@ui-sdk/core/dist/web.css` (what it styles globally).
- Versions (npm and pnpm 12.10.1 on 2026-11-19 21:14 UTC): ui-sdk `latest` 0.1.0-beta.13 (12:26 UTC) and beta.12
  (09:29 UTC) are younger than the one-day policy; the first install attempt of beta.13 made pnpm add two
  `minimumReleaseAgeExclude` entries on its own, which were removed at once; reinstalled with
  `--config.minimumReleaseAgeStrict=true` at **0.1.0-beta.10** (2026-11-18 09:44 UTC). Also `cva` 1.0.0-beta.12,
  `tailwind-merge` 3.7.0, `animejs` 4.5.0, `tailwindcss` and `@tailwindcss/vite` 4.3.5, `@tailwindcss/typography`
  0.5.20, `@tailwindcss/forms` 0.5.11.
- Skill: `npx skills@latest add vercel-labs/ui --skill ui-sdk -y -a claude-code` run in a scratch directory (commit
  `b4dbe88209ecf4dc555225f630268095f510ad49` of vercel-labs/ui, `packages/core/skills/ui-sdk/`); reviewed: `SKILL.md` and
  seven `references/*.md`, documentation only (no scripts, no install commands beyond the package manager); copied to
  `.agents/skills/ui-sdk/`. The installer's `skills-lock.json` was not kept (the root `skills-lock.json` is outside this
  phase's write scope). Two skill habits conflict with repository rules (no JSDoc on app code, Vitest); AGENTS.md says
  the repository wins.
- Built CSS check (`apps/game/dist/_astro/index.*.css`, 146 643 bytes): layer order `properties, ui-sdk, theme, base,
components (components.ui-sdk), utilities, game.primitive, game.semantic, game.synthetic, ui-behaviours,
legacy-shell`; preflight in `base`, `web.css` in `components.ui-sdk`, `@botzin/ui/styles.css`'s `all: revert-layer`
  directly in `components`, no `@tailwindcss/forms` base rules (class strategy), the `legacy-shell` guard last.
- Server rendering probe (scratch, not kept): the example, `Slot`, `Frame`, `Bar`, `Trough` and `Text` inside
  `GameRoot` and a `MessagesContext` rendered with `renderToString` under Bun (`@solidjs/compiler` `generate: 'ssr'`,
  `--conditions solid`): the Portuguese stand-in strings, the meter's ARIA (`role="meter"`, `aria-valuenow`) and the
  gauge's `--gui-gauge-fraction:0.5` came out in the HTML.

## Questions

- **For the owner (2026-11-19):** the global stylesheet keeps ui-sdk's lines verbatim, so Tailwind's preflight and
  `web.css` load on the game page; the legacy shell is protected by a `legacy-shell` layer that reverts every layered
  style outside a game root (removed in T-413). Accept, or prefer dropping preflight (expanded Tailwind imports)?
- **For the owner:** ui-sdk's default look (`web.css`) is reverted inside a game root so the original's look is drawn
  only from the tokens. Keep `web.css` imported (as ui-sdk installs it) or drop it?
- **Open:** `text-box` (ink trimming) is not in Firefox's stable release as far as this phase knows; `Text trim` falls back to
  the line box there. T-413's parity snapshots decide whether labels need a per-role offset instead.
- **Open:** the `cva` beta peers `typescript >= 6`; the repository is on 5.9.3 and typechecks.
- **Open:** Tailwind's automatic detection scans the whole app, so a few utilities come from words in legacy code and
  comments (`[bin:0x…]` citations become empty arbitrary-property rules); harmless and kept off the legacy shell, but
  T-413 may add `@source not` lines for comments-heavy folders.

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-19, re-architect (Opus)

- **Tried:** read the ui-sdk docs shipped with beta.10 (`llms.txt`, `rendering.md`, `core.md` by heading, the Button,
  Separator, Meter and Label pages), ui-sdk.dev core and solid, the vercel-labs/ui sink and `web.css`; installed ui-sdk
  at the newest version the release-age policy admits (beta.10; pnpm's own auto-exclusions for beta.13 removed),
  `cva` beta, `tailwind-merge`, `animejs` 4.5.0 and Tailwind 4.3.5 with typography and forms; installed and reviewed the
  `ui-sdk` skill; built `packages/ui` (12 blocks, one example, the cva configuration with a `game`-aware tailwind-merge,
  variants, the message context, the tween helper, the scoping stylesheet, 7 test files); wired `@tailwindcss/vite`,
  `optimizeDeps`, `src/styles/global.css` and its import into `apps/game`; checked the built CSS; probed server
  rendering in scratch; wrote the spec, ADR 0037 (Proposed), five glossary terms, the AGENTS.md note. Killed five
  mutants by hand: unclamped `valueAt`, a merge config without the role validator, a recipe reading a primitive (first
  survived: the test read only default variants, so it now scans every `*.recipe.ts`), a misspelt token, a changed
  easing value; each failed its test.
- **Oracle:** `pnpm --filter @botzin/ui test`, `lint`, `typecheck`; `pnpm --filter @botzin/game build`, `typecheck`;
  `pnpm --filter @botzin/doc-links start check`; `pnpm lint:root` → PASS
- **Output:** `38 pass 0 fail, 3069 expect() calls, 7 files`; `No problems in 61 files`; `tsc` exit 0 (both);
  game build exit 0, `3 page(s) built`, one CSS file of 146 643 bytes with the layer order in Notes;
  `PASS doc-links check: 4297 citations in 974 files, 163 Covers entries, 0 broken`; root `No problems in 824 files`.
- **Learned:** `web.css` is more than a default look: it sets `color-scheme` on `:root` and styles `a`, `hr`, `code`,
  `kbd` by tag, so importing it verbatim needs a guard for anything outside the new UI; tailwind-merge drops
  `text-game-<role>` against `text-game-<colour>` until taught the theme; Tailwind emits a `properties` layer before
  `@layer ui-sdk`; `bun fmt`'s organize-imports and ESLint's perfectionist disagree on mixed-case named re-exports
  (`packages/ui-behaviours/src/anchor/index.ts` fails `lint` on the committed tree for that reason; `packages/ui` uses
  `export *` in the two index files where it bit).
- **Next:** independent review of ADR 0037; the owner answers the two style questions; T-411 writes the stories
  (`GameRoot` plus a `MessagesContext` from the locale files); T-413 builds the HUD elements on these blocks and
  removes the `legacy-shell` layer with the old shell.

### Closed (orchestrator follow-up pass, 2026-11-20)

- oracle PASS (tests, typecheck, lint, doc-links; attempt log above); ADR 0037 Decision 6(b) restated (the `legacy-shell` layer stays with the legacy shell); milestone validation PASS WITH FOLLOW-UPS (Opus re-architect, `work/t-415/validator.md`; run records `work/runs/be417bd-c2481ae1ca1d70db/` and `work/runs/0b0104a-10f7c9561ec2768b/`).
