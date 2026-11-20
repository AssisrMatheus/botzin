# T-403: UI refactor (milestone, parent)

- **Goal:** G1
- **Agent:** re-architect (one Opus agent per phase, one phase at a time; orchestrator: main loop)
- **Oracle:** every phase's own oracle, then the closing phase T-415 (completion line, e2e, Classic, MVP, Storybook
  build, one Opus validator over the whole milestone)
- **Attempts:** 0/3
- **Depends on:** T-360 (done)

## Objective

Replace the React shell HUD with a localized, scalable, event-driven Solid UI built from pure components in
`packages/`, fed by container components in `apps/game`, with a design system taken from the original game.

## Scope

- Only the web/shell HUD. World-space HUD (player plates) and HUD that must update every frame (wind compass, radar)
  stay in the three.js canvas and keep working with scaling.
- This milestone **overrides and should solve the other open HUD tasks** (T-331, T-327 and any other HUD task: each
  phase that makes one obsolete says so in that task and the closing phase moves it).

## Phases (children, in order; each depends on the one before)

| Task  | Phase                                                                            |
| ----- | -------------------------------------------------------------------------------- |
| T-404 | Astro at the latest v7                                                           |
| T-405 | Paraglide JS localization (en, pt-BR) and Astro i18n routing (`/`, `/en`, `/br`) |
| T-406 | React removed in favour of Solid 2.0                                             |
| T-407 | `packages/ui-behaviours`: anchoring and dragging/windowing                       |
| T-408 | `packages/ui-behaviours`: DPI-aware scaling and zoom-aware UI                    |
| T-409 | Design system and `DESIGN.md` from the original UI; three-tier `game` tokens     |
| T-410 | UI components package (pure components; ui-sdk, Tailwind, cva)                   |
| T-411 | Storybook app, a story for every UI element                                      |
| T-412 | UI testing (Testing Library and Storybook on Bun test, colocated)                |
| T-413 | The HUD elements, pure components plus containers, on the event bus              |
| T-414 | `docs/best-practices/ui.md`, AGENTS.md, skills and specs brought in line         |
| T-415 | Closing: all tests, suites, e2e, validation; superseded HUD tasks closed         |

Each phase agent files its own child task file from `template.md` (id above), works only its phase, appends its
Attempt log, and leaves the tree for the orchestrator to review and commit. **No tests, validation or e2e runs before
T-412 at the earliest; full suites only in T-415** (owner: the work is unrelated to the canvas). The hooks still
lint, typecheck and test edited workspaces on stop: fix what they report, do not go looking for more.

## Owner brief (2026-11-19, verbatim; the source for every phase)

May write: any specs, invariants, tasks, docs and code as needed, AGENTS.md included.

- Packages import each other, apps import packages.
- Use Vite wherever needed.
- Use the `gh api` CLI to explore documentation and fetch GitHub content as raw text.
- It's all TypeScript and Bun.
- Tooling/linter settings and rules are reusable packages too, which the other packages and apps import and re-use.

Required languages: English and Brazilian Portuguese. The original assets already contain these, and we use exactly
the same terms when implementing an existing UI.

Phases:

- Update Astro to latest v7.
- Install https://github.com/generaltranslation/paraglide-js for localization; every UI component MUST be localized.
  Set up Astro internationalization: `/` redirects to the user's language or English as fallback. `/br` or `/en` is
  required. The user might override this or manually type the other `/[lang]`, and if they do, we should not keep
  re-redirecting them.
- Remove React in favour of Solid 2.0: https://docs.solidjs.com/llms.txt;
  https://docs.astro.build/en/guides/integrations-guide/solid-js/
- Create a functional-pattern `./packages/ui-behaviours` package that copies `../odinlite-game` anchoring and
  dragging/windowing behaviours. Its implementation should be the same as how https://github.com/vercel-labs/ui
  implements its own shareable behaviours. Explore its repository and code and implement it similarly.
- Same package: copy `../odinlite-game` scaling behaviours for DPI-aware/scaling and zoom-aware UI, implemented the
  same way vercel-labs/ui implements its shareable behaviours.
- Generate a design system and https://github.com/google-labs-code/design.md from the original game UI: fonts,
  colours, style, texture, taste. Use UI elements extracted from the original game files and read screenshots taken
  from the Proton game. The design system MUST FOLLOW a three-tier token system with primitive + semantic + synthetic
  tokens:
  https://github.com/perimetre/framework/blob/main/packages/ui/src/docs/DesignTokens.stories.mdx and
  https://github.com/perimetre/framework/blob/main/packages/ui/src/docs/TokenNamingConventions.stories.mdx, but
  **WITHOUT BRANDING**; the prefix is `game`. Team colours are the same red-white as the original BUT the user will
  be able to customize/override those.
- Create a new UI-components-only package in `./packages`. It holds all the UI components; every component here is a
  pure component. Storybook is not here. It strictly uses: https://ui-sdk.dev/docs/core; https://ui-sdk.dev/docs/solid;
  https://github.com/vercel-labs/ui/tree/main/apps/docs/app/sink. Install `@ui-sdk/solid` and `@ui-sdk/core` with
  pnpm. Add `optimizeDeps: { exclude: ["@ui-sdk/core"] }` to `vite.config.ts`, so the app and `@ui-sdk/solid` share
  one copy of the core in development. It uses Tailwind CSS (https://tailwindcss.com/docs/installation/using-vite).
  Import the default styles once at the app's entry: `import "@ui-sdk/core/web.css"`. If the app uses Tailwind CSS,
  start its global stylesheet with these lines instead, in place of its own `@import "tailwindcss"`, so Tailwind's
  base styles don't reset them: `@layer ui-sdk; @import "tailwindcss"; @import "@ui-sdk/core/web.css" layer(components);`.
  Add a note to AGENTS.md: before using ui-sdk, follow the ui-sdk skill if it's installed, and read
  `node_modules/@ui-sdk/solid/docs/llms.txt`. To build a new component, also search
  `node_modules/@ui-sdk/solid/docs/core.md` by heading, and read `rendering.md` next to it. Run:
  `npx skills@latest add vercel-labs/ui --skill ui-sdk`.
- Set up Storybook in `./apps` (instead of Ladle like odinlite): https://storybook.js.org/docs/ai/best-practices;
  https://storybook.js.org/docs/ai/setup; https://storybook.js.org/docs/writing-stories/typescript;
  https://storybook.js.org/addons/storybook-solidjs-vite#docgen. Automatic controls from props and docs; components
  manifest for AI agents; set up addons; CSF Next. A story for every single UI element.
- UI testing comes from Testing Library and Storybook; uses Bun test; tests are colocated where applicable.
- Break down the UI elements, from left/right, top to bottom: Score, TeamBalance, MOTDArea, RoundTimer,
  GameLeaderboard, ChatWindow, ChatInput, AimDirection, PowerBar, Inventory + InventorySlot. (Radar and compass are
  not part of this: they come from the three.js canvas.)
- Write `docs/best-practices/ui.md` if it does not exist yet.

Rules:

- Invariant: UI is data-driven, deterministic, pure, while animations are tweened/interpolated between states, never
  extrapolated. Leaf UI elements may use their own non-deterministic time, state and counters, because nothing reads
  them back. (Filed as INV-UI-001.)
- Components, when not using the Vercel ui-sdk, use `cva@beta` (https://cva.style/beta/getting-started/whats-new/;
  https://github.com/joe-bell/cva/blob/main/examples/beta/astro-with-tailwindcss/src/components/button.astro;
  https://cva.style/beta/examples/other-use-cases/), with tailwind-merge and cva's own `clsx`.
- CSS variables control unknowns and variables.
- Animations, tweens and easing use https://animejs.com/documentation throughout. We follow the original game's
  easing and timings: if it is linear, so be it. Use this tween table:

```css
@theme inline {
  /* These custom curves are made by Benjamin De Cock */
  /* REF: https://animations.dev/learn/easing-curves */
  --ease-pui-in-quad: cubic-bezier(0.55, 0.085, 0.68, 0.53);
  --ease-pui-in-cubic: cubic-bezier(0.55, 0.055, 0.675, 0.19);
  --ease-pui-in-quart: cubic-bezier(0.895, 0.03, 0.685, 0.22);
  --ease-pui-in-quint: cubic-bezier(0.755, 0.05, 0.855, 0.06);
  --ease-pui-in-expo: cubic-bezier(0.95, 0.05, 0.795, 0.035);
  --ease-pui-in-circ: cubic-bezier(0.6, 0.04, 0.98, 0.335);

  --ease-pui-out-quad: cubic-bezier(0.25, 0.46, 0.45, 0.94);
  --ease-pui-out-cubic: cubic-bezier(0.215, 0.61, 0.355, 1);
  --ease-pui-out-quart: cubic-bezier(0.165, 0.84, 0.44, 1);
  --ease-pui-out-quint: cubic-bezier(0.23, 1, 0.32, 1);
  --ease-pui-out-expo: cubic-bezier(0.19, 1, 0.22, 1);
  --ease-pui-out-circ: cubic-bezier(0.075, 0.82, 0.165, 1);

  --ease-pui-in-out-quad: cubic-bezier(0.455, 0.03, 0.515, 0.955);
  --ease-pui-in-out-cubic: cubic-bezier(0.645, 0.045, 0.355, 1);
  --ease-pui-in-out-quart: cubic-bezier(0.77, 0, 0.175, 1);
  --ease-pui-in-out-quint: cubic-bezier(0.86, 0, 0.07, 1);
  --ease-pui-in-out-expo: cubic-bezier(1, 0, 0, 1);
  --ease-pui-in-out-circ: cubic-bezier(0.785, 0.135, 0.15, 0.86);
}
```

- Three-tier token system (primitive + semantic + synthetic), links above, **without branding**, prefix `game`.
- Uses Tailwind; create any Tailwind plugin as needed, made as "UI behaviours" in the vercel-labs/ui manner. Also
  use https://github.com/tailwindlabs/tailwindcss-typography and https://github.com/tailwindlabs/tailwindcss-forms.
- `./packages` are "dumb": for Tailwind-built elements, library `dist` files, built files and so on, the consumer
  (mostly an app in `./apps`) is what actually builds whatever is needed. It never imports a `dist`, only the source.
- Must be DPI-scalable. Users will also be able to change UI scaling through a setting; for now they press
  Ctrl+/Cmd+ to scale up/down, like `../odinlite-game`.
- UI elements are NEVER updated every frame FROM THE SIM; they are event-based. Example: the power bar charges while
  the user holds the mouse button. The sim tells the UI something like `{ event: 'powerCharging:start' }` and
  `{ event: 'powerCharging:end' }` (examples; find better names or actions), and the UI uses anime.js to tween the
  frames with the same timing, speed and easing (here linear) the sim expects; ping-pong style.
- UI elements emit and listen to events on the event bus the three.js game also emits to and listens on.
- Complex UI state uses the reducer-like pattern implemented in `../odinlite-game`, but SolidJS best practices matter
  more. Simple state is local state.
- A pure component may hold local state to control itself or its children.
- Uncontrolled components are heavily preferred over controlled ones; prefer attributes + CSS classes + Tailwind
  utilities over handling things in JS, unless the feature requires it or it is cleaner.
- Not every UI is anchored (to the window or to other elements), but the in-game match UI is.
- MOST components have two base variants besides those their requirements define: `preset="classic"` and
  `preset="modern"`. For now only `preset="classic"` is implemented.
- ALL components also have a `theme` variant. For now only `theme="original"`.
- Components must be RSC-compatible: a client-only component only at the closest leaf of the tree that needs it; and
  they must avoid CLS.
- Performance matters; favour hardware-accelerated UI updates (https://motion.dev/docs/performance;
  https://reactz2h.com/chapter_13_animation_and_advanced_ui/series_01_framer_motion_fundamentals/performance_optimization).
- Only the LATEST main browsers: Safari, Firefox, Chrome (and Chromium variants) and Edge.
- Components split into presentational (pure, in `./packages`) and, in each app, a container component that feeds
  the pure component. A container may compose several pure components.
- Event listeners are always disposed/unsubscribed.
- Elements and packages are tree-shakeable.

References: `../odinlite-game` UI implementation, heavily (it has many of these patterns, with React + Ladle instead
of Solid + Storybook); https://github.com/vercel-labs/ui/tree/main/apps/docs/app/sink.

## Notes / evidence

Orchestrator readings of the brief (2026-11-19; a phase that finds one wrong writes it under Questions):

- Astro is already 7.4.4 (`apps/game/package.json`); T-404 moves it and its integrations to the newest 7.x.
- `solid-js` `latest` is 2.0.3 on npm (2026-11-19).
- "React-testing-library" with React removed is read as Testing Library for Solid (`@solidjs/testing-library`).
- "RSC-compatible" in Solid/Astro is read as: server-renderable with no client JS, hydrated (`client:*`) only at the
  closest leaf that needs it.
- Storybook "in `./app`" is read as a new app `apps/storybook` (`@botzin/storybook`).
- ADR 0023 (Classic HUD scales in a centred 4:3 box by box/800) meets the new scaling behaviours in T-408: that phase
  writes the ADR that amends or supersedes it.
- Phase agents run on Opus (`re-architect`), by the owner's instruction for this milestone.

## Questions

- **Owner, 2026-11-19 (localization sources):** both English and Portuguese equivalents exist in the original for
  certain; strings may be in the binary and in image files as well as the language files. Only the UI elements the
  port has are in scope for now, not every UI element of the original.
- **Owner, 2026-11-19 (Solid):** Solid 2.0 is mandatory. Astro uses Vite, so follow Solid 2.0's own documentation for
  its Vite setup when the Astro integration does not support 2.x.

- **Owner, 2026-11-19 (Portuguese wording):** left pending for now. The architecture must be complete so that it works
  the moment the wording arrives: every UI string goes through a message in `packages/i18n`, `pt-BR` has an entry for
  every key (the English wording until then), `/br` builds and runs, and text baked into bitmaps is replaced by
  localized text or per-locale assets, never hard-coded. Supplying Portuguese is then an edit of `pt-BR.json` (and
  per-locale images, if any) and nothing else.

- **Owner, 2026-11-19 (design system, T-409):** the design system may draw on screenshots of the other screens too
  (starting screen, room screen and the rest), not only the match screen, and on the bitmaps the original uses today.

- **Owner, 2026-11-19 (baked text):** the port never bakes text into a bitmap, unlike the original. Every label the
  original draws inside an image (`red team`, `white team`, `team balance`, `CHAT`, `angle`, `direction`, scales) is
  live, localized text from `packages/i18n` over a text-free plate.

- **Owner, 2026-11-19 (no bitmaps):** the UI uses no bitmaps at all. Every UI element is built from real DOM elements,
  styled (CSS, tokens) to look exactly like the original. The look is mapped per UI component (Score, TeamBalance,
  RoundTimer, ChatWindow, PowerBar, InventorySlot…), not per existing bitmap of the original: a bitmap such as
  `top.png` that spans several components is split by component. The original's bitmaps are evidence to measure
  from, never assets the UI loads.

- **Owner, 2026-11-19 (pictorial art):** pictorial art such as icons may use the original's images, served from
  atlases grouped by context (all general icons in one atlas, all weapon icons in another, and so on). Surfaces,
  frames and labels stay real DOM.

- **Owner, 2026-11-19 (visual snapshots):** visual snapshots serve two jobs. (1) Parity: each new component, Classic
  preset, is compared against the original's rendering of it (the per-component crop of the original's frame or
  image). (2) Visual testing and regression: each story's snapshot is compared with its blessed baseline. T-409
  records the per-component reference crops; T-411 (Storybook) and T-412 (testing) build the snapshot runs; T-413
  passes them per component; T-415 runs them all. Parity threshold and tooling follow
  `architecture/validation.md` (95% look rule, `tooling/frame-compare`), baselines are per adapter and re-blessed
  only with the owner's approval.

- **Owner, 2026-11-19 (snapshot tooling):** no paid snapshot service (Chromatic and the like). The owner first
  preferred open-source Playwright, then, shown that INV-PLATFORM-006 forbids new Playwright automation, chose to keep
  the invariant: Storybook visual snapshots are agent-browser screenshots of each story (real GPU, muted, AGENTS.md
  "Jobs"), compared with `tooling/frame-compare`. No Playwright scripts, and no Storybook test tooling that needs
  Playwright to drive a browser.

- **Owner, 2026-11-19 (snapshot tooling, refined; replaces the entry above where they differ):** "Use native storybook
  if available and only fall back for one offs or if native storybook is paid." Order: (1) Storybook's own free,
  local visual-snapshot tooling when it exists for the Solid/Vite framework; (2) agent-browser screenshots plus
  `tooling/frame-compare` for one-offs, for the comparison against the original, and whenever the native route is
  paid or cloud-only. Orchestrator reading, to be confirmed by T-411's findings: a cloud service (Chromatic) is out
  both as paid and because it would upload original art to an outside service (INV-ORIGINALS-005); a browser that
  Storybook's own test tooling drives internally is Storybook's tooling, not automation the project writes, so it
  does not break INV-PLATFORM-006, while any browser script the project writes itself stays on agent-browser. T-411
  reports which driver the native route needs before adopting it.

- **Owner, 2026-11-19 (scope of native Storybook snapshots):** native Storybook tooling is only for the visual
  snapshots of UI components in their stories. It never covers the app or the game: game e2e, Classic, MVP, oracles
  and captures stay on agent-browser (INV-PLATFORM-006), unchanged.

- **Orchestrator decisions in the owner's absence (2026-11-19, T-414; the owner may reverse any of them).** The owner:
  "Ask me all the questions or decide for yourself based on reference or best practices", then "answer the questions
  ... if not possible, note it down for me".
  - **Classic zoom keys** (T-408, [ADR 0035](../../adr/0035-ui-scale-dpi-zoom-and-the-classic-frame.md) Decision 4):
    option B, the page steps the UI scale while the Classic match HUD is up. It is the only option that keeps both ADR
    0023's fit at multiplier 1 and the owner's Ctrl/Cmd + and - rule; T-413 built it.
  - **Weapon pictures** (T-409, T-416, [ADR 0036](../../adr/0036-game-design-tokens.md)): keep their black or lime slot
    field as packed in the `weapons` atlas. The original has no cut-out of them, and the packed field matches its slot
    exactly, where a keyed-out picture would lose the glow.
  - **Team labels** (T-409, ADR 0036): keep the original wording ("red team", "white team") after a colour override.
    The wording is the original's; a colour override changes paint, not names.
  - **Storybook's own snapshot addon** (T-411, [ADR 0038](../../adr/0038-storybook-for-solid-2.md)): not adopted. The
    agent-browser runner is built, free and local, and keeps INV-PLATFORM-006 without a second browser driver
    (`@storybook/addon-vitest` needs Playwright or WebdriverIO).
  - **`@ui-sdk` 0.1.0-beta.13** (T-410, [ADR 0037](../../adr/0037-ui-components-package.md)): not exempted from the
    release-age policy; `@botzin/ui` stays on the newest version the policy admits (beta.10 today). Solid 2.0.3 was
    exempted because the owner made Solid 2 mandatory; nothing in ui-sdk needs beta.13.
  - **Pinned versus global Bun** (T-412, [ADR 0039](../../adr/0039-ui-tests-on-bun-with-testing-library.md)): the
    workspace `test` scripts, which run the pinned Bun, are the only supported way to run UI tests
    (`pnpm --filter @botzin/<dir> test [file]`); a bare global `bun test` is no reading.
  - **Modern contrast** (T-409, ADR 0036): deferred with the Modern preset, which is not built. Recommendation: correct
    the six pairs that fail WCAG AA to AA when Modern is built; Classic keeps the original's pairs for parity.
- **Still open for the owner (2026-11-19).** Agents do not decide these:
  1. **Portuguese wording** (T-405): no copy we hold has it; `pt-BR.json` carries the English wording until then.
  2. **INV-STRUCTURE-002 and INV-STRUCTURE-005 name React** in passing (`invariants/structure.md`); only the owner edits
     an invariant. The shell is Solid 2 since T-406.
  3. **Story baselines without original art** (T-411): may they be committed? Until then every baseline stays
     git-ignored under `work/storybook/`.
  4. **Upstream fix for `storybook-solidjs-vite`'s `exports` resolver** (T-411): filing it needs the owner's account;
     the local patch (`patches/storybook-solidjs-vite@10.7.4.patch`) stays.
  5. **Approval of ADRs 0033 to 0040**: all Proposed; T-415 runs the independent review, the owner approves.
  6. **REA accepts Ghidra 12.1.x only while 12.2 is installed** (found in T-405): agents do not reconfigure analysis
     engines.
  7. **Fonts in builds** (T-413): keep the original font files in production builds, or only the open alternatives
     until the licence check in `packages/fonts/README.md`?
  8. **Atlases in production** (T-413): the release bundle lists `ui/atlases`, but only the development route loads
     it; a production page draws no HUD icon until the asset runtime loads the bundle.
  9. **Tailwind preflight and ui-sdk's `web.css`** (T-410): keep both as ui-sdk installs them (as built, with the
     `legacy-shell` layer and the revert inside a game root), or drop them?

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Validation (2026-11-20, Opus re-architect, milestone T-404 to T-417, HEAD 0b0104a) - PASS WITH FOLLOW-UPS

- **Citations.** `doc-links check`: `PASS doc-links check: 4675 citations in 1149 files, 216 Covers entries, 0 broken`. The new
  code cites its spec or ADR. hud.md `## Covers` lists the containers, hud-events.ts and tween.ts. One false spec claim:
  `docs/specs/game/i18n.md` says Game.tsx and PureClassicHud.tsx use `port_aria_*`, but both hard-code their labels.
- **Oracle.** The records under `work/runs/be417bd-c2481ae1ca1d70db/` are valid: e2e `PASS game e2e`, classic 10/10, mvp 7/7,
  storybook-snapshots FAIL on the two unblessed inventory-slot stories only, alloc 1/3 (the cluster is filed as T-419). Every log
  shows nvidia/ampere and `high=false`. The DYNAMIC-RANGE lines prove the runs used the browser.ts that 0b0104a later committed;
  the rest of be417bd..0b0104a is Storybook snapshot code and docs, which no game suite reads.
- **Frames.** Viewed the port, original and diff side by side for 10 blessed HUD stories, every residual one included. No blessing
  needs undoing as a regression baseline. The rows below 95% stay parity gaps that no task owns.
- **Diff.** No invariant broken. The phases and Rules hold; full table in `work/t-415/validator.md`. PARTIAL: the shell's status
  overlays, debug panel and aria labels are not localized, although their keys exist (shell/PureHud.tsx:44-55,
  Game.tsx:341, PureClassicHud.tsx:216,224). AimDirection re-renders at tick rate while the bot turns (the ADR 0040
  exception; AimDirectionContainer.tsx:21-22). The eslint `sort-named-exports` change (37e5e40) restates Prettier's
  order with the rule still at `error`, which is legitimate.
- **Verdict.** PASS WITH FOLLOW-UPS. MEDIUM: localize the shell strings and fix the i18n.md row; a parity task for Score,
  RoundTimer, MOTD broadcast, Inventory and InventorySlot mounted below 95%; the owner decides the aim exception (or an
  `aim/turn-*` event pair). LOW: a quarter-time linearity bound in PowerBar.test.tsx; solid-js as a peer of ui-behaviours;
  ADR 0035 D5 marked pending T-420; ADR 0037 6(b) wording. ADRs 0033 to 0040: recommend Accept, notes in the review note.

### Closed (orchestrator follow-up pass, 2026-11-20)

- Every phase (T-404 to T-417) passed its own oracle and moved to `done/`; the closing phase's oracle passed on the final
  tree (`work/runs/be417bd-c2481ae1ca1d70db/`, `work/runs/0b0104a-10f7c9561ec2768b/`), and the milestone validation is
  PASS WITH FOLLOW-UPS (`work/t-415/validator.md`). Each follow-up is done or filed: shell strings localized and
  `i18n.md` corrected, the PowerBar quarter-time bound, the ADR 0033, 0035 and 0037 notes and the `hud.md` status line
  (done in this pass); `solid-js` already an optional peer of `ui-behaviours`; AimDirection events T-421; parity rows
  below 95% T-422; already tracked T-418 (SSR), T-419 (allocation cluster), T-420 (canvas UI scale). Owner items: the
  list above and `docs/handoff/2026-11-20-ui-refactor-2.md`.
