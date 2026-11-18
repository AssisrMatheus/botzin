# Handoff 2026-11-18: engine refactor (T-360), session 4

> **Status:** Session note. Follows [`2026-11-17-engine-refactor-4.md`](2026-11-17-engine-refactor-4.md). Orchestrator
> loop for T-360, main loop first.

## State at the end

Nothing runs: no agent, no harness, no worktree under `work/wt/`, no live mutant. The tree is clean but for this
note and the `apps/game/turbo-*.cfg` files. `main` is six commits ahead of `origin/main` (`afb148b`): not pushed.

## What landed

| Commit    | What                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------- |
| `cd3d0db` | T-376 closed: closing validation PASS (clean worktree at `afb148b`; `work/t376-close/`)                       |
| `776c74f` | T-377: 37 renderer helpers moved into `engine/`, `render-kit/` and `debug/`; kit names (Validation 2 PASS)    |
| `7627463` | T-397: `tooling/mutate` safe worktrees, invalid runs, integration tests (Validation 2 PASS, 65/66, S08 equiv) |
| `d467e2b` | T-395: dated versions, a sim lists its clients (Validation 2 PASS, 82/84, B02 and R17 equivalent)             |
| `bf61bd4` | T-367: versions in `hello`, the version gate, the replay header (Validation 2 PASS, 54/55, T15 equivalent)    |
| `1991462` | T-378: the match's params, `resolve`, asset plan and state (Validation 2 PASS, 84/84)                         |

**Batch boundary B1** (after T-376 and T-377, clean worktree at `776c74f`, real GPU, key `776c74f-97ee5c7d1f2375d4`,
`work/t-360/b1/`): Classic 10/10. test:e2e 231 checks pass, 2 fail, both `[dev] allocation` (the open app-wide gate:
T-331, T-327, T-328, T-340). The commit before T-376 fails the same check the same way (`work/t-360/b1/base/`); a
site-by-site comparison shows no moved file gained a site. Written up in T-370's "Batch boundary B1".

MVP 7/7 on the real GPU with T-367 and T-378 together (`work/t378/runs/mvp/`, `work/t367/runs2/`).

Filed: T-398 (the validator checks a replay's sim version against the release it holds; after T-392).

## Test, oracle and golden changes this session, and why

- T-377: `debug/dev-inspector.test.ts` expects the dynamic import at its new path. The oracle's "no kit import from
  `renderer/`" list was extended (water modules: T-389; `dev-assets.ts`: T-392; five tests), recorded in render-kit.md
  and in those tasks.
- T-395: `e2e/versions.ts` follows the dated form, adds cases 1b and 1d, and uses client versions whose text order and
  number order disagree. Fixed oracle `work/t395/oracle/` (84 mutants).
- T-397: 16 integration tests drive the built binary; fixed oracle `work/t397/oracle/` unchanged.
- T-367: new `e2e/net-versions.ts`; fixed oracle `work/t367/oracle/` (55 mutants). Replay format `VERSION` 2; no sim
  value or state hash changed.
- T-378: the singleton tests in `sim/{difficulty,items,scenario}.test.ts` pass choices as arguments;
  `trajectory-flight.test.ts` lost its `chooseDifficulty` calls; `dev-inspector.test.ts` and `dev-camera.test.ts`
  follow `new URL(href)`. A non-numeric `seed`, `idle`, `shots` or `lag` is now refused by `resolve` (named change).
  Fixed oracle `work/t378/oracle/` (84 mutants; the closing validator re-anchored 11 that the fix moved).
- No golden or tolerance changed.

## Decisions the orchestrator made that the owner may overrule

1. **T-395, stamp order:** a publisher refuses a version stamp that is not strictly newer than the newest one already
   published (two publishes in one second; the repeated hour when daylight saving time ends). In versions.md and the
   ADR 0032 amendment. The alternative was to document both cases only.
2. **T-367, scope:** widened to `packages/sim` (replay header, format version 2) so the task's "Replay header fields"
   item could close. `packages/sim/dist` was not rebuilt: nothing in the browser reads the replay header.
3. **T-378:** the URL is read inside the scene (`scenes/match/url-params.ts`), because the shell may not import
   `scenes/match/`; `resolve` is strict where the URL reading was lenient.

## Main loop versus delegated (this session)

| Kind      | Children            | Attempts          | First-pass validations                    |
| --------- | ------------------- | ----------------- | ----------------------------------------- |
| Main loop | T-377, T-378        | 2, 2              | 0/2                                       |
| Delegated | T-397, T-395, T-367 | 2 (resumed), 3, 2 | 0/2 (T-397's first pass was last session) |

Running totals with the last session: first-pass validations 0/5 main loop, 1/5 delegated. T-377 failed its first
pass on two document lines only; T-378 on a reducer that did not match the engine it will replace and on test
strength; T-395 and T-367 on test strength (untested schemas; an untested default transport and a gate that could be
bypassed) plus one real defect each caught by reading (a wrong "Serving" rule; the room fragment passed to a log
call). With the fixed-oracle rule every task closed in two validator passes.

## Tooling notes

- `work/par/worktree.py` has `--clean` (HEAD alone, HEAD's lockfiles), an empty `--paths` means the same, and repeated
  `--link`, `--paths` and `--copy` flags now accumulate. Before, an empty `--paths` applied the whole uncommitted diff
  and a repeated `--link` kept only the last one.
- zsh does not split an unquoted variable: pass a link list as separate arguments or build it in Python. Three browser
  runs this session failed only because a worktree had no `work/` inputs; check `ls work/wt/<name>/work` before a run.
- The Bash hook rewrites `${...}` inside heredocs to empty text: write files that contain template literals with the
  Write tool.
- A validator that runs while a worker edits the same tree can see a half-edited state (T-367's first MVP run, 0/7):
  rerun on the final files before believing a cross-task failure.
- An old `lint-staged automatic backup` stash predates this session and was left alone.

## Owner questions (open)

1. Close T-360 without the app-wide zero-allocation tasks (T-331, T-327, T-328, T-340), or wait for them? At B1 they
   are the only failing checks.
2. Covers: only pages whose code T-360 builds (picking and the rule pages exempt)?
3. Delete the empty `apps/game/turbo-*.cfg` files?
4. The three decisions above.
5. Push `main` (six commits)?

## Next

1. T-379 (main loop): the engine facade, the match registered as a scene still running the old body; restore the
   registry's full `satisfies Record` (note in the task); specify the debug capability record (Q4). Then batch
   boundary B2: test:e2e, Classic, MVP and levers on one key, in a `--clean` worktree.
2. Phase C (T-380 to T-389), about five in parallel after B2, validators running fixed oracles through
   `tooling/mutate`; T-381 wires `scenes/match/state.ts` and gives `planTransport` its final arguments.
3. Phase D (T-390 to T-393), then T-371, T-394 and T-398.
