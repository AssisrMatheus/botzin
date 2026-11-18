# Handoff 2026-11-18: engine refactor (T-360), session 4

> **Status:** Session note. Follows [`2026-11-17-engine-refactor-4.md`](2026-11-17-engine-refactor-4.md). Orchestrator
> loop for T-360. The owner asked for a fresh session to carry on; "How the next session works" below is the owner's
> method for it.

## State at the end

No agent runs. `main` is pushed to `origin` up to `2297740`; `384687b` (T-399) and this note are local. The tree
holds **T-379's uncommitted work** (below) and nothing else. No worktree is left under `work/wt/`. The `apps/game/turbo-*.cfg` files are deleted (owner).

## What landed

| Commit    | What                                                                                                       |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| `cd3d0db` | T-376 closed: closing validation PASS                                                                      |
| `776c74f` | T-377: 37 renderer helpers moved into `engine/`, `render-kit/` and `debug/`; kit names (Validation 2 PASS) |
| `7627463` | T-397: `tooling/mutate` safe worktrees, invalid runs, integration tests (Validation 2 PASS, 65/66)         |
| `d467e2b` | T-395: dated versions, a sim lists its clients (Validation 2 PASS, 82/84)                                  |
| `bf61bd4` | T-367: versions in `hello`, the version gate, the replay header (Validation 2 PASS, 54/55)                 |
| `1991462` | T-378: the match's params, `resolve`, asset plan and state (Validation 2 PASS, 84/84)                      |
| `2297740` | handoff draft; T-398 filed (the validator checks a replay's sim version)                                   |
| `384687b` | T-399: a publisher only stamps the local time (owner; Validation 1 PASS)                                   |

**Batch boundary B1** (after T-376 and T-377, clean worktree at `776c74f`, real GPU, `work/t-360/b1/`): Classic
10/10; test:e2e 231 pass, 2 fail, both `[dev] allocation`, the open app-wide gate, which the tree before the moves
fails the same way. Written up in T-370.

## T-379 (main loop): uncommitted, not validated

The engine facade exists and the match runs as a registered scene on it; the owner's URL rule (below) is applied in
the same change. The task's Attempt 1 lists every file, test change, deferral and moved oracle anchor
([T-379](../tasks/open/T-379-engine-facade-match-runs-registered.md)).

- **Passing on the tree** (real GPU, `work/orch-1118/t379c-*.out`): `tsc`, ESLint, `bun test src` (one known failure:
  `loaded-world.test.ts` needs `agent-browser` on PATH), `e2e/run.ts --only dev:match`, `--only dev:page`,
  `--mode restart --strict`. MVP, `bots`, `scenario` and `e2e/net-versions.ts` were still running when this note was
  written: read `work/orch-1118/t379c-{mvp,bots,scenario,net-versions}.out` first (`work/orch-1118/t379-checks.sh`
  reruns the set).
- **Open oracle items:** the seam-shape check in the match group; the match-to-match reload check through
  `loadScene`; the allocation oracle (P7 gone, no new site).
- **Files:** `apps/game/src/engine/{engine,loop,ktx-textures}.ts` and `engine.test.ts`, `engine/scenes/navigation.ts`,
  `pages/_page.ts`, `_page-params.ts` and their tests, `scenes/{params,registry}.ts`,
  `scenes/match/{scene,resolve}.ts` and tests, `scenes/match/net/{select-transport,room}.ts` and tests,
  `renderer/match-engine.ts`, `shell/Game.tsx` (`shell/match-input.ts` deleted),
  `render-kit/world/{environment,interior-materials,interior-view,map-world}.ts`,
  `render-kit/stack/{world-fog.ts,world-fog.test.ts,features/fog.ts}`, `debug/planted-leak.ts`, three source-pinning
  tests; specs `shell.md`, `engine/{engine-and-scene,scene-management,file-layout,render-kit}.md`, `scenes/match.md`.

## Owner rules and decisions given this session

1. **Only the page reads the URL.** "Nowhere on the engine it should read the url, it should receive as params. The
   only part that reads the url is the astro endpoint that reads it and converts to the params." Implemented as
   `apps/game/src/pages/_page-params.ts` (the one read) and `_page.ts` (the page's capabilities: reload, share a room,
   write the scene). The app is a static build, where Astro frontmatter cannot see the query, so the page's island
   calls the reader; say so if server-side Astro is wanted instead. In `shell.md` "The page URL",
   `engine-and-scene.md` "The page", and memory.
2. **Versions:** stamp the local time and nothing more (T-399 removed the "newer than the last" refusal).
3. **Allocation:** the app-wide zero-allocation tasks are one optimization task of their own, [T-400](../tasks/open/T-400-zero-per-frame-allocation.md)
   (T-327, T-328, T-330, T-331 and T-340 are its children), outside T-360.
4. **T-360 is done when the orchestrator says so.** Decision: it closes when T-379 to T-393 are done and the closing
   suites pass on one key, with T-360's own allocation sites gone and none added. T-371 (warm-up measurements), T-394
   (trigger queues), T-398 (replay sim check) and T-400 follow as their own tasks, outside T-360.
5. `main` may be pushed; the `turbo-*.cfg` files were deleted.

## How the next session works (owner, 2026-11-18)

Past parallel sessions (`2026-11-09-orchestrator-parallel-t132-t180.md`, the T-223 map sessions of 2026-11-12, the
allocation close-out of 2026-11-17) ran up to four workers at once, each on write paths no other worker touched, with
one batched validator for the tasks that finished together. They stalled when hunks interleaved in
`renderer/match-engine.ts`. The rest of T-370 cuts that one file, so the method is:

1. **Finish T-379 first** (main loop): the three open oracle items, then its validator, commit, and batch boundary B2
   (test:e2e, Classic, MVP and levers on one key, plus `--mode restart` and the allocation oracle), in a
   `worktree.py add b2 --clean` worktree.
2. **Split `match-engine.ts` mechanically before any cut** (one move-only commit, main loop): the body's concerns into
   one file each under `scenes/match/` (sim loop, net session, driver and placement, sequence choice, pools and
   views, camera, effects, audio, HUD overlays, world boot), still called from one `create`. No behaviour change.
   After it, each Phase C task owns its own file.
3. **Scoped worktrees for the work, not only for validators.** One Sonnet `re-analyst` per Phase C task (T-380 to
   T-389), five at once, each in its own scope-only worktree
   (`python3 work/par/worktree.py add <task> --paths <the task's write paths> --link <the work/ inputs>`; check
   `ls work/wt/<task>/work` before any browser run). The orchestrator brings a finished worktree's diff into the main
   tree under `flock -x work/.tree.lock` and commits it; workers never touch the main tree or git.
4. **One validator per batch, not per task.** The orchestrator draws each task's mutation list before the work starts
   (`work/<task>/oracle/`), the worker writes its tests against it, and a single `re-architect` runs every list of the
   batch through `tooling/mutate` and gives one verdict per task. A second pass happens only for a task that failed.
5. **Move-only commits need no validator:** typecheck, lint, the same test count and one browser smoke, checked by
   the orchestrator; the batch validator reads the diff.
6. **Full suites only at B2, B3 and B4**, with the allocation baseline taken once per batch.
7. Phase D (T-390 to T-393) the same way where its tasks do not chain; `renderer/match-engine.ts` is deleted in T-393.

## Test, oracle and golden changes this session, and why

- T-377: `debug/dev-inspector.test.ts` follows the moved import. The "no kit import from `renderer/`" list was
  extended (water modules: T-389; `dev-assets.ts`: T-392; five tests).
- T-395 and T-399: `e2e/versions.ts` follows the dated form (cases 1b, 1d; versions whose text and number order
  disagree). Oracle `work/t395/oracle/` (84 mutants; none tested the rule T-399 removed).
- T-397: 16 integration tests drive the built binary; oracle `work/t397/oracle/`.
- T-367: new `e2e/net-versions.ts`; oracle `work/t367/oracle/` (55 mutants). Replay format `VERSION` 2; no sim value
  or state hash changed.
- T-378: the singleton tests pass choices as arguments; a non-numeric `seed`, `idle`, `shots` or `lag` is refused by
  `resolve`. Oracle `work/t378/oracle/` (84 mutants).
- T-379 (uncommitted): listed in its Attempt 1; it moves anchors of the T-378 and T-367 oracles.
- No golden or tolerance changed.

## Main loop versus delegated (this session)

| Kind      | Children                   | Attempts             | First-pass validations |
| --------- | -------------------------- | -------------------- | ---------------------- |
| Main loop | T-377, T-378, T-379 (open) | 2, 2, 1              | 0/2                    |
| Delegated | T-397, T-395, T-367, T-399 | 2 (resumed), 3, 2, 1 | 1/3 (T-399)            |

Running totals with the last session: first-pass validations 0/5 main loop, 2/6 delegated. First passes failed on
test strength and document lines far more than on wrong code; two real defects were caught by reading (a wrong
"Serving" rule; the room fragment passed to a log call). That is why the next session draws the mutation list before
the work and validates per batch.

## Tooling notes

- `work/par/worktree.py`: `--clean` (HEAD alone, HEAD's lockfiles), an empty `--paths` means the same, and repeated
  `--link`, `--paths` and `--copy` flags accumulate.
- zsh does not split an unquoted variable, and the Bash hook rewrites `${...}` in a command line and in heredocs to
  empty text: pass lists as separate arguments, put multi-step checks in a script file (`work/orch-1118/t379-checks.sh`
  is the shape), and write files that contain template literals with the Write tool. Four browser runs were lost to
  this.
- A validator that runs while a worker edits the same tree can see a half-edited state: rerun on the final files
  before believing a cross-task failure (T-367's first MVP run).
- `agent-browser` is at `apps/game/node_modules/.bin/agent-browser`, not on the shell's PATH. A dev server the owner
  runs on port 4321 serves the main tree; do not start a second one.
- An old `lint-staged automatic backup` stash predates this session and was left alone.

## Next

1. T-379: read the four pending check outputs; add the seam-shape check and the match-to-match reload check to the
   e2e harness; run the allocation oracle; validator (it re-anchors the T-378 and T-367 oracles the URL rule moved);
   commit; B2.
2. The mechanical split of `match-engine.ts`, then Phase C five wide as above; B3.
3. Phase D; B4; every engine spec page whose code T-360 built has `## Covers`; close T-360.
4. Then, outside T-360: T-371, T-394, T-398, T-400.
