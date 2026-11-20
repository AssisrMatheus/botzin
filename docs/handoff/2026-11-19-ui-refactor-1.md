# Handoff 2026-11-19: UI refactor (T-403), session 1

> **Status:** Session note, final: paused by the owner mid-milestone. Follows
> [`2026-11-19-engine-refactor-9.md`](2026-11-19-engine-refactor-9.md). Orchestrator loop on the UI refactor milestone:
> parent [`T-403`](../tasks/done/T-403-ui-refactor.md), one Opus agent per phase, in order.

## Read first

`docs/tasks/done/T-403-ui-refactor.md`: the owner's brief, and every owner decision of this session under
"Questions" (they outrank the brief where they differ). Then `docs/best-practices/solidjs.md` and `docs/specs/ui/`.

## Where the milestone stands

| Phase                                                  | State                                     | Commit                          | Notes                                                |
| ------------------------------------------------------ | ----------------------------------------- | ------------------------------- | ---------------------------------------------------- |
| T-404 Astro latest v7                                  | built                                     | `22de4be`                       | astro 7.4.13                                         |
| T-405 Paraglide, `/en` `/br`                           | built; Portuguese wording pending (owner) | `de8542b`, `3540ea7`, `8cc35dd` | ADR 0033; `research/languages.md`                    |
| T-406 React → Solid 2.0                                | built                                     | `5ccb770`, `a814bc3`            | Solid 2.0.3 through `@solidjs/vite-plugin`, ADR 0034 |
| T-407 behaviours: anchor, drag, window                 | built                                     | `a814bc3`                       | `packages/ui-behaviours`                             |
| T-408 behaviours: scale                                | built; owner decision open                | `421c328`                       | ADR 0035                                             |
| T-409 design system                                    | built                                     | `2f3d78b`                       | `packages/design-system`, ADR 0036                   |
| T-410 components package                               | built                                     | `273e756`                       | `packages/ui`, ADR 0037                              |
| T-411 Storybook                                        | built                                     | `c1d483a`                       | `apps/storybook`, ADR 0038                           |
| T-412 UI testing                                       | **in progress, uncommitted**              | —                               | see "Uncommitted tree"                               |
| T-413 HUD elements and containers                      | not started                               | —                               |                                                      |
| T-414 docs (`best-practices/ui.md`, AGENTS.md, skills) | not started                               | —                               |                                                      |
| T-415 closing: suites, e2e, validator                  | not started                               | —                               |                                                      |

Side tasks: T-416 icon atlas step (`e8e4a8e`, `asset-pack atlas`), T-417 captures of the original's HUD states
(`3b137a8`; frames in `work/t-417/frames/`), Solid 2 guide (`097fdd2`), INV-UI-001 (`b0cf7e5`).

"Built" means the phase's own narrow oracle passed (build, typecheck, unit tests). **No phase has had its validator
pass, and no e2e, Classic or MVP suite has run since the shell moved to Solid** (owner: validation waits for the last
phases). All tasks stay in `tasks/open/` until T-415. ADRs 0033 to 0038 are Proposed and unreviewed.

## Uncommitted tree

T-412 was stopped twice: once from Remote Control, then, after a fresh agent had picked the work up, by the owner's
"stop worker and hand off". The second agent was stopped as it began writing the spec, so most of the phase's code is
in the tree, **uncommitted and unverified by the orchestrator** (no test, lint or typecheck was run on it after the
stop):

- `packages/ui-testing/` (new): the shared Bun preload, the Solid compile plugin and the test helpers.
- `packages/ui`: 13 colocated `*.test.tsx` rendering tests among 28 new files under `src/`, a `bunfig.toml`, and a
  `package.json` edit.
- `apps/storybook`: `bunfig.toml`, new files under `src/` (the story-driven test), `package.json`.
- `apps/game`: `test/solid-preload.ts` deleted (moved to the shared package), `bunfig.toml` and `package.json` edited.
- `packages/ui-behaviours`: `bunfig.toml`, `package.json`. And `pnpm-lock.yaml`.

Missing: the `T-412` task file with its Attempt log, `docs/specs/ui/testing.md`, the turbo and docs wiring (items 4
and 5 of the phase), and any proof that the oracle passes. No background job or server was left running.

Next session: run the phase oracle on the tree as it is (`bun test` through the package scripts in `packages/ui`,
`packages/ui-behaviours`, `packages/design-system`, `apps/storybook` and the shell and page tests of `apps/game`,
then lint and typecheck). Brief a new Opus agent to finish from there: read `git status` and `git diff`, keep what is
sound, write the task file and the spec, wire the scripts. The phase's scope: (1) the shared test package, (2) a
colocated rendering test for every `@botzin/ui` component, (3) the stories as a Bun test source with no browser
driver, (4) `test` scripts and `turbo.json`, (5) `docs/specs/ui/testing.md`. Never discard this work without the
owner's word.

## Owner decisions this session (all recorded in T-403)

- Solid 2.0 is mandatory; 2.0.3 allowed with its `minimumReleaseAgeExclude` entries. No other exclusions: agents pin
  the newest version the release-age policy admits (`@ui-sdk/*` is on beta.10 for that reason).
- Portuguese wording is pending; the localization path must stay complete so it works the moment the wording arrives.
- The UI uses no bitmaps: real DOM styled to look exactly like the original, mapped per component. No baked text.
  Pictorial art (icons) uses the originals from per-context atlases.
- Visual snapshots compare each Classic component with the original and serve as regression tests. Tooling: native
  Storybook if free and local, for UI stories only; otherwise agent-browser plus `frame-compare`. INV-PLATFORM-006
  stays as it is ("Keep agent-browser"). T-411 built the agent-browser runner.
- The design system may draw on every screen of the original and its bitmaps.

## Open owner questions

1. **Classic zoom keys (T-408, ADR 0035 Decision 4):** B, the page steps the UI scale (recommended; opt-in `zoomKeys`
   is built), A, keys do nothing on Classic for now, or C, drop the ADR 0023 fit.
2. **Weapon pictures (T-409, T-416):** keep their black/lime slot field in the atlas (as built) or key them out.
3. **Team labels (T-409):** still "red team" / "white team" after a colour override?
4. **Modern contrast (T-409):** correct the six pairs that fail WCAG AA?
5. **Storybook's own snapshot addon (T-411):** it needs Playwright inside; adopt it, or keep the agent-browser runner?
6. **Baselines (T-411):** may baselines of stories without original art be committed?
7. **Upstream (T-411):** the `exports`-map fix carried as `patches/storybook-solidjs-vite@10.7.4.patch`.
8. **Portuguese wording (T-405):** no copy we hold has it; T-405 is at 3/3 attempts on that point.
9. **Invariants:** INV-STRUCTURE-002 and 005 still name React in passing (owner-only edit).
10. **`@ui-sdk` beta.13:** allow it past the release-age policy, as Solid 2.0.3 was?

Unanswered, T-413 is briefed with: B, fields kept, original labels kept.

## Carried into T-413

- Add `work/t-417/frames/` to the design system's reference manifest and drop its nine `MISSING_REFERENCES`.
- Serve `client/ui/atlas/` from the dev server and add the atlases to the release bundle (T-416 left both unwired).
- Declare the design system's fonts in both apps (T-411: the example's buttons overflow without them).
- Copy T-417's findings (script execution through the debugger's console route, the `screenShot()` stamp) to
  `docs/research/`.
- The ported shell's deviations from the Solid guide disappear with the components it replaces.

## Carried into T-414 and T-415

- `skills-lock.json` lacks the `ui-sdk` skill; `docs/tasks/index.md` and the progress counts need the new tasks.
- File the follow-up to move to `@astrojs/solid-js` 8 when it is published (ADR 0034 Decision 7).
- T-415: full suites on the real GPU, the snapshot and parity runs, one Opus validator over the milestone, the
  independent review of ADRs 0033 to 0038, then close the superseded HUD tasks (T-331, T-327).
- REA accepts Ghidra 12.1.x only and 12.2 is installed (found in T-405): owner's call, agents do not touch it.

## Next three steps

1. Finish and commit T-412.
2. T-413: the eleven HUD elements (Score, TeamBalance, MOTDArea, RoundTimer, GameLeaderboard, ChatWindow, ChatInput,
   AimDirection, PowerBar, Inventory, InventorySlot) as pure components with stories, tests and parity snapshots,
   their containers in `apps/game` on the event bus (sim events, never per-frame updates), and the old shell removed.
3. T-414, then T-415.
