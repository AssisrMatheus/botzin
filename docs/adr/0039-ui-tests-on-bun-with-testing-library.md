# 0039. UI tests on Bun with Testing Library for Solid, jsdom, a test tween clock, and stories as Bun tests

- **Status:** Accepted (owner, 2026-11-20: "Move to solid instead of react"); proposed (re-architect, T-412, 2026-11-19); independent review done (T-415 validator, 2026-11-20, `work/t-415/validator.md`: recommends Accept). Moves the Bun preload of ADR
  0034 Decision 5 into a shared package (its rule is unchanged).
- **Date:** 2026-11-19

## Context

The owner's brief (T-403, "Owner brief") asks for UI tests from Testing Library and the Storybook stories, on Bun
test, colocated where applicable, with every UI element server-renderable ("RSC-compatible", read in T-403 as
server-renderable with no client JS). React was removed in T-406, so "React-testing-library" is read as Testing Library
for Solid (T-403, "Notes / evidence"). Constraints: INV-UI-001 (deterministic UI; tweens interpolate between known
states), INV-PLATFORM-006 (no browser automation the project writes other than agent-browser), INV-PLATFORM-005 (every
script on Windows, Linux, macOS), and the owner's snapshot decisions in T-403 (visual snapshots on agent-browser).

What forced the shape, found while building it (T-412 Attempt log):

- `bun test` resolves the `node` export condition, which gives Solid's server builds; `--conditions` is a command-line
  flag only, not a `bunfig.toml` key, and the hooks run `bun test <file>` plainly. A DOM test therefore needs the
  preload itself to load Solid's browser development builds.
- ui-sdk ships prebuilt `dist/<name>.js` compiled for one renderer; its `solid` export condition names JSX source,
  which the app's Vite plugin compiles. Tests must compile the same source for the same result.
- Solid 2 stages writes until a microtask; a test must `flush()` after a mount or an event.
- anime.js runs on `requestAnimationFrame` and `Date.now`, and on `Element.animate`, which jsdom lacks.
- One Bun process cannot load Solid's server and browser builds together, yet a server-rendering check must compare
  server markup with a client mount.

## Decision

1. **One shared, source-only test package, `@botzin/ui-testing`** (`packages/ui-testing`), a `devDependency` of
   every Solid UI workspace. Two preloads, named in each workspace's `bunfig.toml`: `preload-dom` (`packages/ui`,
   `packages/ui-behaviours`, `apps/storybook`) and `preload-server` (`apps/game`, replacing
   `apps/game/test/solid-preload.ts`). One Bun plugin compiles JSX with `@solidjs/compiler` for `dom` or `ssr`, swaps
   the builds Bun picked for the browser development builds under `dom`, and loads ui-sdk from its JSX source.
2. **Testing Library for Solid** (`@solidjs/testing-library` 1.0.0-rc.2, the Solid 2 line; `latest` 0.8.10 is Solid
   1), with `@testing-library/user-event`, `@testing-library/jest-dom` matchers on Bun's `expect`, and axe-core.
   `render` and the user-event session flush Solid after each step.
3. **jsdom** as the test DOM, with the gaps ui-sdk's testing reference lists filled, because ui-sdk's testing
   reference and Testing Library are written against it.
4. **Tween time belongs to the test.** The DOM preload replaces `requestAnimationFrame`, `Date.now` and
   `Element.animate` with one test clock and a small Web Animations model; tests advance it explicitly; a tween left
   running after unmount fails the test. No test waits on a wall clock (INV-UI-001).
5. **Server rendering is checked per component** by rendering its cases module in a child `bun` on the server preload
   (no DOM) and comparing normalised markup with a client mount of the same cases.
6. **Stories are a Bun test source**: `apps/storybook/src/stories/stories.test.tsx` renders each CSF Next story's
   portable component on the DOM preload, with no browser. Visual snapshots stay on the agent-browser runner (ADR
   0038).
7. **A coverage guard** (`packages/ui/src/coverage.test.ts`) fails when a component has no colocated test or cases
   module, as the story coverage test does for stories.

## Why

- **Storybook's Vitest addon (`@storybook/addon-vitest`, portable stories in Vitest browser mode)**: rejected. It runs
  on Vitest, not Bun test (owner rule), and its browser mode drives a browser through Playwright or WebdriverIO, which
  INV-PLATFORM-006 rules out for automation the project sets up. Rendering `story.Component` on Bun keeps the stories
  as the test source with no driver.
- **happy-dom** (Bun's documented DOM for `bun test`): not chosen. ui-sdk's testing reference, its probe recipe and
  Testing Library target jsdom and list jsdom's gaps; matching that reference keeps their advice usable. happy-dom
  stays an option if jsdom's start-up cost ever matters.
- **Per-workspace preloads (the T-406 layout)**: rejected. Three workspaces would copy the plugin, the build swap and
  the clock, and drift.
- **Fake timers or real time for tweens**: Bun's `setSystemTime` moves `Date.now` but runs no frames, and real time
  makes tests slow and order-dependent. The test clock gives exact, repeatable tween values.
- **`--conditions=browser` on each `test` script**: rejected, because the hooks and agents run `bun test <file>`
  without the script, which would silently load the server builds.
- **Server markup snapshots on disk**: rejected for the comparison with a live client mount, which needs no blessing
  and catches the first-paint differences the owner's rule is about.

## Consequences

- Every new `@botzin/ui` component needs `<Name>.test.tsx` and `<Name>.cases.tsx` beside it, or the package's test
  fails.
- Every story must render without a browser, settle its tweens and pass axe; a story that needs real layout or
  painted colours cannot assert on them here (contrast and layout stay real-browser checks).
- `@solidjs/testing-library` is a release candidate; a breaking release before 1.0 touches `render.ts` only.
- The build swap in the plugin names files inside `solid-js`, `@solidjs/web`, `@solidjs/signals`, `@ui-sdk/solid` and
  `storybook-solidjs-vite`; upgrading one of them reruns the package's `solid-plugin.test.ts` and the suites above.
- `@botzin/ui-testing` must never import `@botzin/ui` or `@botzin/ui-behaviours` (workspace cycle).
- UI tests run only through the workspace `test` scripts, which use the pinned Bun (the root `bun` devDependency);
  a bare global `bun test` is not a supported reading (orchestrator decision 2026-11-19, T-414, owner may reverse; T-403 "Questions"; T-412 found the global Bun passing where the
  pinned one failed).
