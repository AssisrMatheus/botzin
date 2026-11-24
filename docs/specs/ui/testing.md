# UI testing

> **Status:** Built (T-412). `packages/ui-testing` (`@botzin/ui-testing`): the shared Bun test setup for the Solid UI
> packages and apps, with a colocated rendering test and server-rendering cases for every component of `@botzin/ui`
> and every Storybook story run as a Bun test with no browser driver. Checked by `bun test` through the `test` script
> of `packages/ui-testing`, `packages/ui`, `packages/ui-behaviours`, `packages/design-system`, `apps/storybook` and
> `apps/game`, plus two mutation checks (a broken component's test fails; a story that throws fails its story test).
> Decision record: [ADR 0039](../../adr/0039-ui-tests-on-bun-with-testing-library.md).

How the components of [`components.md`](components.md), the behaviours of [`behaviours.md`](behaviours.md) and the
stories of [`storybook.md`](storybook.md) are tested. The owner's rule (T-403, "Owner brief"): UI tests come from
Testing Library and the Storybook stories, run on Bun test, and sit beside the file they test. "React-testing-library"
in the brief is read as Testing Library for Solid (`@solidjs/testing-library`), since React was removed (T-406).
INV-UI-001 binds every test: tween time is driven by the test, never by a wall clock, and no test waits on a timer.
No browser driver is written for these tests (INV-PLATFORM-006); visual snapshots stay on the agent-browser runner of
[`storybook.md`](storybook.md#visual-snapshots).

## Commands

| Command                                                    | What                                                                                                                              |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @botzin/ui test`                            | Rendering tests, server-rendering checks, the coverage guard, unit tests                                                          |
| `pnpm --filter @botzin/storybook test`                     | Every story as a DOM test, the story coverage test, the runner's tests                                                            |
| `pnpm --filter @botzin/ui-testing test`                    | The setup's own tests: the tween clock, easings, markup, the plugin                                                               |
| `pnpm --filter @botzin/ui-behaviours test`                 | The behaviours on the DOM preload                                                                                                 |
| `pnpm --filter @botzin/game test`                          | The shell's tests on the server preload, then the HUD containers' tests (`*.dom.test.tsx`) on the DOM preload (`bunfig.dom.toml`) |
| `pnpm --filter @botzin/ui test src/<area>/<Name>.test.tsx` | One component while iterating                                                                                                     |

Every script runs `bun test` plainly; the preload comes from the workspace's `bunfig.toml`, so the hooks' `bun test
<file>` gets the same setup. Run the tests through these scripts: they run the pinned Bun (the root `bun`
devDependency), while a bare global `bun test` may be an older Bun that passes where the script fails (T-412; the
orchestrator's decision, T-403 "Questions").

## The shared setup

`@botzin/ui-testing` is a private, source-only package: every entry points at a `.ts` or `.tsx` file and the consumer's
Bun compiles it; it has no `dist`. Workspaces take it as a `devDependency` and name one of its preloads in
`bunfig.toml` `[test] preload`:

- **`@botzin/ui-testing/preload-dom`** (`packages/ui`, `packages/ui-behaviours`, `apps/storybook`, and the package's
  own tests): a DOM on the globals ([The DOM](#the-dom)), then the Solid plugin for `dom`, jest-dom's matchers on
  Bun's `expect`, ui-sdk's strict mode (`__UI_SDK_STRICT__`: its development warnings throw), the tween clock
  ([Tween time](#tween-time)), and an `afterEach` that unmounts what the test rendered (`cleanup`) and fails the test
  when a tween is still running afterwards.
- **`@botzin/ui-testing/preload-server`** (`apps/game`, and the child process of
  [Server rendering](#server-rendering)): the Solid plugin for `ssr` and no DOM, so a component that touches `window`
  or `document` while rendering throws.

The Solid plugin (`src/solid-plugin.ts`) compiles every `.tsx`/`.jsx` with `@solidjs/compiler` (ADR 0034: Bun's
transpiler knows only React's JSX) for the target renderer, without hydration markers, and loads stylesheet imports as
empty modules. Bun resolves the `node` export condition and `bun test` takes `--conditions` only on its command line,
so for `dom` the plugin itself swaps the files Bun picked for the browser development builds: `solid-js` and
`@solidjs/web` server builds to `solid.dev.js` and `web.dev.js`, `@solidjs/signals` production to development,
`storybook-solidjs-vite`'s `node` entry to its browser entry and its Solid 1 renderer to its Solid 2 renderer (the swap
its Vite preset makes). On both targets, ui-sdk's prebuilt `dist/<name>.js` loads from the JSX source its `solid`
condition names (`dist/solid/<name>.jsx`), compiled here as the app's Vite plugin compiles it. Each swap is a
re-export, so every importer shares one module instance.

The package's entries, one module each, imported only by tests:

| Entry              | For                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------ |
| `./render`         | `render` that flushes Solid, `setupUser` whose actions flush, `screen`, `flush`            |
| `./game`           | `createGameRender`, the game frame around a render ([The game wrapper](#the-game-wrapper)) |
| `./messages`       | `localeMessages`, `localeTexts`, `TEST_LOCALES`: the real messages of each locale          |
| `./time`           | `advanceTweens`, `settleTweens`, `runningTweens`, `leakedTweens`: tween time               |
| `./server`         | `checkServerRendering` ([Server rendering](#server-rendering))                             |
| `./axe`            | `checkAccessibility` ([Accessibility](#accessibility))                                     |
| `./console`        | `captureConsole`: console warnings and errors as data ([Story tests](#story-tests))        |
| `./preload-dom`    | The DOM preload                                                                            |
| `./preload-server` | The server preload                                                                         |

`dom.ts`, `easing.ts`, `markup.ts`, `server-runner.ts` and `solid-plugin.ts` are internal: no entry exports them.

## The DOM

The UI test workspace installs jsdom’s canvas peer so axe can measure text when checking accessible labels.

jsdom 31 (`src/dom.ts`), chosen over happy-dom because ui-sdk's testing reference and Testing Library are written
against it. One window at 1280 x 720 CSS pixels, `pretendToBeVisual`, at `http://localhost/`. Its DOM names become
the process's globals; where Bun already defines a name a page also has (`Event`, `EventTarget`, `AbortController`,
`navigator`, …) jsdom's replaces it, because jsdom accepts only its own classes in `dispatchEvent` and
`addEventListener`'s `signal`. Bun keeps the JavaScript built-ins, timers, `URL`, `TextEncoder`, `crypto` and
`performance`. The gaps a framework renderer leaves in jsdom are filled as ui-sdk's testing reference lists them:
popover methods (and `[popover]` shown), `getAnimations`, `scrollIntoView`, `checkVisibility`, `getClientRects`,
`elementFromPoint(s)` and a `ResizeObserver` that never reports. The test DOM lays nothing out and computes no styles
from the Tailwind build: a test checks classes, attributes and inline styles, not painted pixels.

## Tween time

Components animate through `@botzin/ui/motion` on anime.js ([components](components.md#animation)). In tests,
`src/time.ts` puts both of its engines on one test clock, installed before any component loads:

- `requestAnimationFrame` queues its callback until the test advances; `cancelAnimationFrame` forgets it.
- `Date.now` is the test clock, starting at 2026-01-01T00:00:00Z. The function itself is replaced, because anime.js
  keeps the `Date.now` it finds when it loads and starts its engine from it, and Bun 1.4.5 restores the real system time
  once the tests start; `setSystemTime` also moves `new Date()`, and the preload re-applies it before each test.
- `Element.animate` is a small Web Animations model on the same clock: two keyframes per property, the CSS easing
  (`linear`, the keywords, `cubic-bezier`, `steps`; `src/easing.ts`), delay, iterations, direction, `commitStyles`,
  `finish`, `cancel`, `finished`, and the end values written at the end (`fill: forwards`).

A test moves time with `advanceTweens(ms)` (one frame `ms` later) or `settleTweens()` (17 ms frames until nothing
runs; it fails on a looping tween instead of spinning). After each test the preload advances two frames, counts what
still runs (`leakedTweens`) and fails the test when a tween outlived its component; then the clock jumps to the next
whole second, so every test starts on the same frame phase and its values do not depend on the tests before it. No
test uses `setTimeout`, `Bun.sleep` or a polling wait.

## Rendering tests

Every component file `src/<area>/<Name>.tsx` of `@botzin/ui` has `<Name>.test.tsx` beside it. A rendering test:

- renders through `renderGame` (the package's `src/test-support.tsx`, [The game wrapper](#the-game-wrapper)) or plain
  `render` when the frame is not the point;
- finds elements by role and accessible name (`screen.getByRole`), as a user or an assistive technology does;
- checks what the component's spec promises: the element and its role, the recipe's class string
  (`<name>Recipe({...})` equal to `className`), the variant attributes (`expectVariantAttributes`: `data-game-preset`
  and `data-game-theme` only when the caller set them), the ARIA state, localized text, and keyboard and pointer
  behaviour through `setupUser` (each action followed by `flush()`);
- drives a value change and its tween with the tween clock, checking that the tween runs between the two known states
  and lands on the second (INV-UI-001);
- checks that unmounting removes listeners and cancels tweens;
- runs [Accessibility](#accessibility) on what it rendered, and [Server rendering](#server-rendering) on the
  component's cases.

`render` and `setupUser` flush Solid 2's staged writes, so a test asserts on the settled DOM.

## The game wrapper

`createGameRender({ GameRoot, MessagesContext, scaleAttrs })` (`./game`) returns a `render` that frames the tree the
way the game and the story frame ([storybook](storybook.md#the-story-frame)) do, outermost first: the UI scale layer
(`scaleAttrs` of `@botzin/ui-behaviours/scale` for a user multiplier on a base of 1), the messages of one locale
(`MessagesContext`), and `GameRoot` with a preset and theme. Options: `locale` (`en` or `pt-BR`), `scale`, `preset`,
`theme`, `noMessages`. The parts come in from the caller because `@botzin/ui` and `@botzin/ui-behaviours` import this
package for their tests, and importing them back would make a workspace cycle.

The messages are the locales' real texts from `@botzin/i18n` (`./messages`): each key becomes a function that fills its
`{name}` placeholders, the shape of Paraglide's compiled `m.<key>`, without compiling Paraglide. A test that renders
with them shows the locale's own wording.

## Server rendering

The owner's "RSC-compatible" rule, read in T-403 as server-renderable with no client JS. Every component has
`<Name>.cases.tsx` beside its test: a default export mapping a case name to a function returning the tree.
`checkServerRendering(new URL('<Name>.cases.tsx', import.meta.url))`:

1. renders every case on Solid's server build with `renderToString`, in a child `bun` on the server preload with no
   DOM (one process cannot hold Solid's server and browser builds at once);
2. fails a case that throws, logs a console warning or error, or finds a DOM global;
3. mounts the same case on the client and compares the two markups after normalising both (`src/markup.ts`): attribute
   and class order, style spacing (both parsed by the test DOM), whitespace-only text, comments and hydration keys do
   not count; generated ids compare by the shape of the references between them; `aria-disabled` beside a native
   `disabled` is dropped (ui-sdk writes both on the server, where it cannot tell the element is a button). Everything
   that decides layout and paint counts. Equal markup means the first paint is final.

The test asserts the returned case names, so a case cannot disappear unnoticed.

## Accessibility

`checkAccessibility(element)` (`./axe`) runs axe-core on the element's subtree and fails with every violation. Rules
that judge a whole page (`region`, `landmark-one-main`, `page-has-heading-one`, `document-title`, `html-has-lang`)
are off because components are checked as fragments; `color-contrast` and `color-contrast-enhanced` are off because
the test DOM computes no colours (contrast is a real-browser check). Every rule axe can decide from markup and ARIA is
on.

## Story tests

`apps/storybook/src/stories/stories.test.tsx` makes the stories a Bun test source with no browser driver. It imports
every `*.stories.tsx` under `src/stories`, and for each CSF Next story (`_tag: 'Story'`) renders its portable component
(`story.Component`, which `storybook-solidjs-vite` builds with `composeStory`: the preview's decorators, the story
frame, the meta's and the story's args and render) on the DOM preload. Each story must:

- mount without throwing;
- put something inside the story frame (`[data-story-frame]`);
- settle its tweens (`settleTweens`) and unmount without one left running;
- pass [Accessibility](#accessibility);
- log no console warning or error (`captureConsole`).

A story file with no story fails, and so does an empty story tree. Interaction and assertion tests stay in the
components' colocated tests; the stories prove every documented state renders. Story coverage of the exported
components is [storybook.md#coverage](storybook.md#coverage).

## Coverage

`packages/ui/src/coverage.test.ts` fails when a component has no colocated test. It follows the package's `exports` to
the `.tsx` files their entries re-export, and walks every other `.tsx` under `src/` (tests, cases and the test support
aside), so a component left out of `exports` is held to the same rule. For each `<Name>.tsx`:

- `<Name>.test.tsx` exists beside it and imports from `./<Name>.tsx` every PascalCase component the file exports;
- `<Name>.cases.tsx` exists beside it and the test passes it to `checkServerRendering`.

## Covers

- `packages/ui-testing/` the shared setup: the DOM and server preloads, the Solid plugin, the DOM, tween time,
  render, the game wrapper, messages, server rendering, axe and console capture
- `packages/ui/src/bar/Bar.test.tsx` rendering test
- `packages/ui/src/bar/Bar.cases.tsx` server-rendering cases
- `packages/ui/src/button/Button.test.tsx` rendering test
- `packages/ui/src/button/Button.cases.tsx` server-rendering cases
- `packages/ui/src/display/Display.test.tsx` rendering test
- `packages/ui/src/display/Display.cases.tsx` server-rendering cases
- `packages/ui/src/divider/Divider.test.tsx` rendering test
- `packages/ui/src/divider/Divider.cases.tsx` server-rendering cases
- `packages/ui/src/example/ScaleControlExample.test.tsx` rendering test
- `packages/ui/src/example/ScaleControlExample.cases.tsx` server-rendering cases
- `packages/ui/src/frame/Frame.test.tsx` rendering test
- `packages/ui/src/frame/Frame.cases.tsx` server-rendering cases
- `packages/ui/src/gauge/Gauge.test.tsx` rendering test
- `packages/ui/src/gauge/Gauge.cases.tsx` server-rendering cases
- `packages/ui/src/icon/AtlasIcon.test.tsx` rendering test
- `packages/ui/src/icon/AtlasIcon.cases.tsx` server-rendering cases
- `packages/ui/src/panel/Panel.test.tsx` rendering test
- `packages/ui/src/panel/Panel.cases.tsx` server-rendering cases
- `packages/ui/src/root/GameRoot.test.tsx` rendering test
- `packages/ui/src/root/GameRoot.cases.tsx` server-rendering cases
- `packages/ui/src/slot/Slot.test.tsx` rendering test
- `packages/ui/src/slot/Slot.cases.tsx` server-rendering cases
- `packages/ui/src/text/Text.test.tsx` rendering test
- `packages/ui/src/text/Text.cases.tsx` server-rendering cases
- `packages/ui/src/trough/Trough.test.tsx` rendering test
- `packages/ui/src/trough/Trough.cases.tsx` server-rendering cases
- `packages/ui/src/test-support.tsx` the package's game frame and variant check
- `packages/ui/src/coverage.test.ts` the guard: a colocated test for every component
- `packages/ui/src/motion/tween.test.ts` the tween helper under the test clock
- `packages/ui/bunfig.toml` the DOM preload
- `packages/ui-behaviours/bunfig.toml` the DOM preload
- `apps/storybook/bunfig.toml` the DOM preload
- `apps/storybook/src/stories/stories.test.tsx` every story as a Bun test
- `apps/game/bunfig.toml` the server preload for the shell's tests
- `apps/game/bunfig.dom.toml` the DOM preload for the match HUD containers' tests (T-413)
- `packages/ui/src/hud/` the HUD elements' rendering tests and server-rendering cases (T-413)
- `apps/game/src/shell/match-hud/` the containers' DOM tests (T-413)
