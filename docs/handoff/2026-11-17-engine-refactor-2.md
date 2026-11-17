# Handoff 2026-11-17: engine refactor (T-360), session 2

> **Status:** Session note. Orchestrator loop for T-360 (children T-361 to T-372), main loop first. Follows
> [`2026-11-17-engine-refactor.md`](2026-11-17-engine-refactor.md).

## What landed

Nothing committed this session. Commits so far: `c184f2b` (spec set), `e7e0e60` T-361, `9c0dc3b` T-362, `a089b5b`
T-363, `acbbf38` T-372, `64c247f` T-364.

## Test or oracle changes, and why

- `apps/game/src/renderer/scene-objects.test.ts`: the class coverage map's module paths follow the T-368 moves (a
  location, not a rule).
- Path strings that followed the moves: lever `source:` fields, `e2e/allocation-profile.test.ts` module URLs,
  `e2e/classic.ts` (one test path).
- Proposed, not applied: T-368's zero-allocation clause (Question below).

## Main loop versus delegated

| Child | Who              | Attempts | First-pass validation | What the validator flipped                                                   |
| ----- | ---------------- | -------- | --------------------- | ---------------------------------------------------------------------------- |
| T-365 | Codex re-analyst | 2 (open) | FAIL                  | 14 rule lines survive removal (mutants); `tooling/index.md` entry incomplete |
| T-368 | main loop        | 1 (open) | not yet validated     |                                                                              |

Running totals: first-pass validations 0/3 main loop, 0/3 delegated. Delegated failures keep being test strength
(mutants), like the main loop's; worth naming "tests that fail when each rule's line is removed" in every worker brief
(T-365's attempt-2 brief does).

## Running at the end of the session

- **T-365** (Codex `t-365-release`, attempt 2): brief `work/t-360/brief-t-365-attempt2.md`; the validator's mutation
  scripts are in `work/t365-validate/`. When it reports `SCOPE: DONE`, check its diff and run records (keys churn; the
  validator re-runs on the current key), then send it to a fresh validator. Its files: `tooling/release/`, four
  schemas in `packages/game-schema/schema/`, the `tooling/release` member lines in `Cargo.toml`, `Cargo.lock`,
  `pnpm-lock.yaml`, `tooling/index.md`, `docs/specs/release/versions.md` (Covers), its task file.
- **T-368** (main loop, attempt 1, uncommitted, nothing running): 53 files moved from `renderer/` to
  `render-kit/{stack,shapes,world}/` with imports rewritten (`work/t-360/t368-move.py`); `features/index.ts` is
  `features/registry.ts`; `render-kit/stack/render-stack.ts` `createRenderStack` and the match built through it.
  `tsc` clean; `bun test src` 1274/1275 (the one failure needs `agent-browser` on PATH); `e2e --mode dev` passes all
  but the allocation checks (main's T-314 baseline). The task file's Attempt log lists the remaining steps 2-6:
  kit names and `shape-view.ts`, the material audit, the `/__dev/kit/` test scene and frame comparison, the spec's
  `Covers` and amendments, then the Classic suite and the allocation check.
- Other sessions' uncommitted files in the tree: `docs/modern-rendering/*`, `docs/handoff/2026-11-17-modern-rendering-*`,
  `apps/game/turbo-*.cfg` (Turbo scratch). Leave them; stage only a child's own paths.

## Questions and requests for the owner

1. **Q-T368a, the zero-allocation clause** (`docs/research/open-questions.md`): main already fails the allocation
   gate (T-314, 107 sites, the same set on T-368's tree). Proposal: T-368 passes when it adds no site main lacks;
   absolute zero stays a T-360 DONE criterion through T-314.
2. Still open from session 1: run-record keys covering only what a suite reads; deleting `work/t-360/park-t365/`.

## Owner direction, end of session

- **No stopping for context length.** The orchestrator prompt drops its "CONTEXT" stop rule; the session runs until
  DONE or until only the owner's answers are missing.
- **Per-frame allocation is to be avoided for real**, not waived (answers Q-T368a). First thing next session: dispatch
  an agent to find why main fails the allocation gate, whether and how the reorganisation (T-361 to T-368) changed
  allocation, and the fixes.
- Since the notes above: the kit names are applied (`shape-template.ts`, `static-view.ts`, `interior-view.ts`;
  `match-scene-objects.ts` back in `renderer/`, its shape loading in the kit); `tsc` and ESLint clean. See T-368's
  Attempt log.

## Next

1. T-365: collect attempt 2, validate, commit (it compiles now, so no parking).
2. T-368: continue attempt 1 from step 2 of its Attempt log; keep `apps/` still while any browser suite runs (Vite
   reloads on edits). Run harnesses from `apps/game` with `../../target/debug/run-record run --suite <name> --adapter
rtx3070 -- bun run e2e/<harness>.ts …` (through `pnpm --filter`, the cwd is `tooling/run-record`).
3. Then T-366 (needs T-365), T-367, T-369, T-370, T-371 and the closing suites, as in session 1's "Next".
