# T-412: UI testing, Testing Library and the Storybook stories on Bun test, colocated

- **Goal:** G1
- **Agent:** re-architect (Opus; phase worker of T-403)
- **Oracle:** `bun test` through the `test` script (pinned Bun) of `packages/ui-testing`, `packages/ui`,
  `packages/ui-behaviours`, `packages/design-system`, `apps/storybook` and `apps/game` (at least `src/shell src/pages`):
  0 fail; `packages/ui/src/coverage.test.ts` fails when a component has no colocated test or cases module.
  `pnpm exec turbo run lint typecheck --continue` filtered to those six workspaces passes.
  `pnpm --filter @botzin/doc-links start check` passes. Two mutation checks, run and reverted: (a) a component's markup
  broken makes its test fail; (b) a story that throws makes `apps/storybook/src/stories/stories.test.tsx` fail.
- **Attempts:** 1/3 (Attempts 1 and 2 below were stopped by the owner, not failed; Attempt 3 is the first full one)
- **Depends on:** T-410, T-411

## Objective

One shared Bun test setup for the Solid UI workspaces, a colocated rendering and server-rendering test for every
`@botzin/ui` component with a guard that fails when one is missing, and every Storybook story run as a Bun test with
no browser driver ([`../../specs/ui/testing.md`](../../specs/ui/testing.md), ADR 0039).

## Scope

- May write: `packages/ui-testing` (new); tests, cases and `test-support.tsx` in `packages/ui/src`; `bunfig.toml` and
  `package.json` of `packages/ui`, `packages/ui-behaviours`, `apps/storybook`, `apps/game`;
  `apps/storybook/src/stories/stories.test.tsx`; `pnpm-lock.yaml`; `docs/specs/ui/`, `docs/specs/game/shell.md`,
  `docs/adr/`, `docs/architecture/tooling.md`, `docs/architecture/workspaces.md`; this file; `work/t-412/`.
- Must not touch: component source beyond lint autofixes, the canvas, T-413 HUD elements, snapshot baselines.
- No e2e, Classic, MVP or browser runs (T-403).

## Done when

- [x] `packages/ui-testing`: DOM and server preloads, the Solid plugin, jsdom, tween clock, render, game wrapper,
      messages, server rendering, axe, console capture; each entry has a user; internal modules are not exported
- [x] A colocated `<Name>.test.tsx` and `<Name>.cases.tsx` for each of the 13 component files (15 exported components)
- [x] `packages/ui/src/coverage.test.ts` guards it (mutation: `Divider.test.tsx` moved away → 2 fail)
- [x] `apps/storybook/src/stories/stories.test.tsx` renders all 43 stories of 13 files (57 tests = 43 + 13 + 1)
- [x] Mutation (a): `data-game-theme` removed from `Divider.tsx` → `Divider > each tone, a caller class and the variants
reach the recipe` fails; reverted
- [x] Mutation (b): a throwing child added to `Divider.stories.tsx` `Horizontal` → `Blocks/Divider > Horizontal …`
      fails; reverted
- [x] `test` scripts present in all six workspaces; `turbo.json` unchanged (`test` already depends on `transit`)
- [x] `docs/specs/ui/testing.md` with `## Covers`, linked from the specs index; ADR 0039
- [x] Oracle passes (Attempt 3)

## Notes / evidence

- Testing library: the owner's "React-testing-library" is read as `@solidjs/testing-library` (T-403 Notes); version
  1.0.0-rc.2 on the `next` tag is the Solid 2 line (`latest` 0.8.10 is Solid 1). Versions are the newest the
  release-age policy admits on 2026-11-19: `@testing-library/jest-dom` 8.0.0 (published 2026-11-19T03:09Z) and
  `@testing-library/user-event` 14.6.13 (2026-11-18T23:59Z) are too new, so 7.0.1 and 14.6.12 stay.
- jsdom over happy-dom: ui-sdk's testing reference (`node_modules/@ui-sdk/solid/docs/core.md` around line 7985,
  `.agents/skills/ui-sdk/references/testing.md#jsdom`) targets jsdom and lists its gaps (ADR 0039).
- Bun 1.4.5 (the pinned `bun` the `test` scripts run) restores the real system time once the tests start, where the
  global Bun 1.4.3 kept a preload's `setSystemTime`. anime.js starts its engine from `Date.now` at import
  (`animejs/dist/modules/engine/engine.js:141`, `new Engine(now())`; `core/helpers.js:35`, `const now = Date.now`), so
  on 1.4.5 the engine started on the wall clock, ahead of the test clock, and never ticked: 6 tween tests failed in
  `packages/ui`, 1 in `packages/ui-testing`. Fixed in `time.ts` by replacing `Date.now` itself and re-applying
  `setSystemTime` before each test. The earlier "0 fail" readings were taken with the global Bun.
- `@botzin/ui-behaviours` lint: the 17 `perfectionist/sort-named-exports` errors in `src/{anchor,drag,scale,window}/index.ts`
  were already in the committed files (`a814bc3`, `421c328`); the uncommitted change adds only a devDependency and a
  `bunfig.toml`, which lint does not read, and no lint plugin moved in `pnpm-lock.yaml`. Fixed with the workspace's
  `lint:fix` (type exports sorted in place).

## Questions

- None for the owner. ADR 0039 needs the independent review with 0033 to 0038.

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-19, re-architect (Opus)

- **Tried:** started the shared test package and the first component tests.
- **Oracle:** not run.
- **Output:** stopped by the owner from Remote Control; work left uncommitted.
- **Learned:** —
- **Next:** a fresh agent picks the work up from the tree.

### Attempt 2: 2026-11-19, re-architect (Opus)

- **Tried:** built `packages/ui-testing` (preloads, Solid plugin, jsdom, tween clock, server-rendering check, axe,
  console, game wrapper, messages), 13 colocated tests and cases modules in `packages/ui`, `stories.test.tsx`, the
  `bunfig.toml` files, and moved `apps/game/test/solid-preload.ts` into the shared server preload.
- **Oracle:** not run by the agent; stopped by the owner ("stop worker and hand off") as it began the spec.
- **Output:** tree recorded in `docs/handoff/2026-11-19-ui-refactor-1.md` "Uncommitted tree". The orchestrator then
  measured 0 fail in all six workspaces with the global Bun 1.4.3, and lint failing in `ui-behaviours`.
- **Learned:** —
- **Next:** finish items 1 to 5 of the phase.

### Attempt 3: 2026-11-19, re-architect (Opus)

- **Tried:** reviewed the package: dropped dead exports (`./markup` entry; `axeFindings`, `renderOnServer`, the server
  types, `cubicBezierAt`, the `fireEvent`/`within` re-exports), fixed the import order in `server.ts` and the
  "happy-dom" comment in `packages/ui/bunfig.toml`. Added `packages/ui/src/coverage.test.ts`. Fixed the tween clock
  for the pinned Bun 1.4.5 (Notes). Fixed the 17 `ui-behaviours` lint errors with `lint:fix`. Wrote
  `docs/specs/ui/testing.md`, ADR 0039, this file; updated `shell.md` (its `Covers` named the deleted preload),
  `storybook.md`, the specs and ADR indexes, ADR 0034 Decision 5 (pointer only), `tooling.md` and `workspaces.md`.
- **Oracle:** see the commands in the header → PASS (output below, logs in `work/t-412/`)
- **Output:** Bun 1.4.5-canary.1 through each `test` script: ui-testing `19 pass, 0 fail`; ui `137 pass, 0 fail`
  (22 files); ui-behaviours `142 pass, 0 fail`; design-system `44 pass, 0 fail`; storybook `98 pass, 0 fail`; game
  `2175 pass, 0 fail` (its whole `src`). `turbo run lint typecheck --continue` on the six: `Tasks: 14 successful, 14
total`. `PASS doc-links check: 4428 citations in 1050 files, 200 Covers entries, 0 broken`; `pnpm lint:root`
  `No problems in 832 files`. Mutations (a) and (b) and the guard mutation failed as expected and were reverted.
- **Learned:** the `test` scripts run the pinned Bun 1.4.5, not the global 1.4.3; a reading taken with a bare `bun test`
  outside the script can pass where the script fails.
- **Next:** the orchestrator reviews and commits; ADR 0039 goes to the independent review.

### Closed (orchestrator follow-up pass, 2026-11-20)

- oracle PASS (tests, typecheck, lint, doc-links; attempt log above); the PowerBar linearity test now bounds the quarter and three-quarter times (follow-up pass); milestone validation PASS WITH FOLLOW-UPS (Opus re-architect, `work/t-415/validator.md`; run records `work/runs/be417bd-c2481ae1ca1d70db/` and `work/runs/0b0104a-10f7c9561ec2768b/`).
