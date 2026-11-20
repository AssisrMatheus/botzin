# T-414: UI docs: `docs/best-practices/ui.md`, AGENTS.md, skills and specs brought in line

- **Goal:** G1
- **Agent:** re-architect (phase agent of T-403)
- **Oracle:** `pnpm lint:root` (root files and `docs/`) passes; `pnpm --filter @botzin/doc-links start check` reports 0
  broken; a grep over `AGENTS.md`, `.agents/skills/botzin-*`, `.claude/agents`, `.codex/agents`, `docs/architecture`,
  `docs/specs`, `docs/best-practices` and the indexes finds no line that calls the shell or its HUD React (history
  excluded: ADR context, done tasks, handoffs, research; the owner-only invariant text is reported, not edited); every
  page under `docs/specs/ui/` and `docs/best-practices/ui.md` is linked from an index. No browser, e2e or suite runs.
- **Attempts:** 1/3
- **Depends on:** T-413 (parent: T-403)

## Objective

Write the UI review rules, and bring AGENTS.md, the project skills, the specs and the project memory in line with the
Solid UI that T-404 to T-413 built.

## Done when

- [x] `docs/best-practices/ui.md` written, linked from `docs/best-practices/index.md`, AGENTS.md's Documentation table
      and the UI specs index
- [x] AGENTS.md: repo table, commands (UI tests through the workspace script), allocation rule wording, ui-sdk section,
      Documentation row
- [x] Skills: `botzin-best-practices`, `botzin-architecture`, `botzin-validation`, `botzin-browser`,
      `botzin-orchestrator` (`references/suites.md`, `references/briefs.md`); `skills-lock.json` has `ui-sdk`
- [x] Memory: `progress.md`, glossary, architecture and specs indexes; follow-up T-418 filed
- [x] Orchestrator decisions and the still-open owner questions recorded in T-403 "Questions" and in ADRs 0035 to 0039
- [x] Oracle passes: lint, grep and index parts pass (Attempt 1); `doc-links check` 0 broken once the T-415 task file
      landed (the 4 broken `T-415` citations were a concurrent worker's)

## Notes / evidence

- Write paths: `docs/` (no invariant), `AGENTS.md`, `.agents/skills/botzin-*`, `skills-lock.json`.
- `skills-lock.json`'s `computedHash` is the `skills` CLI's folder hash (sha256 over each file's relative path and
  bytes, sorted by path; `computeSkillFolderHash` in `skills` 1.7.6 `dist/cli.mjs:1185`). The same function reproduces
  the recorded `typegpu` hash (`b5716a4e…`) from `.agents/skills/typegpu/`, and gives `7fe990e9…` for
  `.agents/skills/ui-sdk/`. Source path in vercel-labs/ui `main`: `packages/core/skills/ui-sdk/SKILL.md`
  (`gh api repos/vercel-labs/ui/git/trees/main?recursive=1`). `skills` 1.9.0's function gives other values for both
  folders, so a later `npx skills` run may rewrite both entries.
- `pnpm --filter @botzin/ui exec bun --version` prints 1.4.5 (the root `bun` devDependency); the global `bun` is
  1.4.3. `pnpm --filter @botzin/ui test src/divider/Divider.test.tsx` runs one file through the script (4 pass).
- Not wired yet, for T-415: the canvas HUD (radar, compass, plates) does not read `readUiScale` (ADR 0035 Decision 5);
  only `@botzin/ui-behaviours` calls it today.
- `.claude/agents/` and `.codex/agents/` name no React and no UI test command; unchanged.

## Questions

None new; the owner's open list is in T-403 "Questions".

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-19, re-architect (Opus)

- **Tried:** wrote `docs/best-practices/ui.md` (rules, reasons, owner pointers, checklist; every claim checked against
  the specs and the code at `908f790`); linked it from the best-practices index, AGENTS.md, the UI specs index and the
  architecture index. AGENTS.md: UI packages in the repo table, the UI test command, "Solid DOM UI" in the allocation
  rule, a pointer in "ui-sdk references", a Documentation row. Skills: React HUD gone from `botzin-architecture` (and
  three UI rows), DOM UI rows and rules in `botzin-best-practices`, story snapshots in `botzin-browser` and
  `botzin-validation`, Storybook rows in the orchestrator's suites (not run by the closing-suites hook) and a UI line in
  its briefs. `skills-lock.json` `ui-sdk` entry (Notes). `specs/ui/testing.md` commands use the workspace script.
  Glossary: UI preset, UI theme, presentational component, container, HUD event, motion value, tween clock, cases
  file, client leaf. Orchestrator decisions in T-403, T-408, T-409, T-411 and ADRs 0035 to 0039; ADR 0034 points at
  T-418; `progress.md` counts and milestone state; the stale T-331 row.
- **Oracle:** `pnpm lint:root` → `✓ No problems in 838 files`. `pnpm --filter @botzin/doc-links start check` →
  `FAIL … 4 broken`, all `T-415` citations in files this task did not touch (`apps/game/e2e/allocation-profile.ts:525`,
  `allocation-profile.test.ts:301`, `shell/match-hud/MatchHud.dom.test.tsx:58`, `match-hud/atlases.ts:54`), written by
  a concurrent T-415 worker in the tree; they resolve when the T-415 task file exists. No broken link from this task's
  files. React grep: remaining hits are the owner-only `invariants/structure.md` (lines 16, 40; open question 2 in
  T-403), the history bullet `progress.md:257`, and non-shell uses (`koota.md` comparison, `state.md` "like a React
  reducer", `testing.md` on the brief's wording and Bun's transpiler). Every page under `docs/specs/ui/` is in
  `specs/ui/index.md`; `best-practices/ui.md` is in `best-practices/index.md`.
- **Learned:** the `skills` CLI changed its folder hash between 1.7.6 and 1.9.0.
- **Next:** the orchestrator re-runs `doc-links check` once T-415's file is filed, reviews and commits.

### Closed (orchestrator follow-up pass, 2026-11-20)

- oracle PASS: lint, grep and index parts (attempt 1), and `doc-links check` 0 broken since T-415's file landed (follow-up pass); milestone validation PASS WITH FOLLOW-UPS (Opus re-architect, `work/t-415/validator.md`; run records `work/runs/be417bd-c2481ae1ca1d70db/` and `work/runs/0b0104a-10f7c9561ec2768b/`).
