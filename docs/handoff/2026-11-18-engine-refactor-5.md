# Handoff 2026-11-18: engine refactor (T-360), session 4

> **Status:** Session note. Follows [`2026-11-17-engine-refactor-4.md`](2026-11-17-engine-refactor-4.md). Orchestrator
> loop for T-360. **Phases A and B of T-370 are done; batch boundary B2 is taken. Phase C is prepared and not
> started** (owner: "don't start phase c"). "How the next session works" is the owner's method for it.

## State at the end

Nothing runs: no agent, no harness, no worktree under `work/wt/`, no live mutant. The tree is clean. `main` is pushed
to `origin`.

## What landed

| Commit    | What                                                                                               |
| --------- | -------------------------------------------------------------------------------------------------- |
| `cd3d0db` | T-376 closed: closing validation PASS                                                              |
| `776c74f` | T-377: 37 renderer helpers moved into `engine/`, `render-kit/` and `debug/`; kit names             |
| `7627463` | T-397: `tooling/mutate` safe worktrees, invalid runs, integration tests                            |
| `d467e2b` | T-395: dated versions, a sim lists its clients                                                     |
| `bf61bd4` | T-367: versions in `hello`, the version gate, the replay header                                    |
| `1991462` | T-378: the match's params, `resolve`, asset plan and state                                         |
| `384687b` | T-399: a publisher only stamps the local time (owner)                                              |
| `cc06a54` | the method below, T-400, how T-360 closes                                                          |
| `343e833` | T-379: the engine facade, the match as a registered scene, and only the page reads the URL (owner) |

Every task closed on its second validator pass at the latest (T-399 on its first). Filed: T-398 (the validator checks
a replay's sim version), T-400 (app-wide zero allocation, merging T-327, T-328, T-330, T-331, T-340).

## Batch boundaries

- **B1** (after T-376 and T-377, `776c74f`, `work/t-360/b1/`): Classic 10/10; test:e2e 231 pass, 2 fail (the app-wide
  allocation gate, which the tree before the moves fails the same way).
- **B2** (after T-379, clean worktree at `343e833`, real GPU, one key `343e833-bf95c8bd9381ab61`, `work/t-360/b2/`):
  **Classic 10/10, MVP 7/7, levers PASS, `--mode restart` PASS, `--mode restart --reload` PASS, test:e2e 232 pass and
  2 fail.** The two failures are `[dev] allocation`: real clock 127 unaccepted sites, manual clock 2, the level of the
  tree before the refactor (123 and 2), with no site under `src/engine/`, `src/pages/` or
  `src/scenes/match/scene.ts`. T-360's P7 is gone. That gate is T-400's now.

## What T-379 changed that later work must know

- **The engine** (`engine/engine.ts` `createEngine`) owns the renderer, the KTX2 loader (`engine/ktx-textures.ts`), the
  loop and the scene manager. A scene's context has `bus`, `canvas`, `debug`, `fetchText`, `ktx`, `loop`, `page`,
  `renderer`, `versions`. The viewport, pointer, asset runtime and audio are not on it yet.
- **The match** is `scenes/match/scene.ts` (`matchSceneOf(createBody)`), registered in `scenes/registry.ts`. Its body is
  still `renderer/match-engine.ts`: `createMatchEngine(context, data)` returns `scene: { activate, dispose, frame }` and
  the seams. `frame(info)` reads the loop's cells (`info.time[FRAME_DELTA_S]`, `[FRAME_ELAPSED_S]`): reading
  `info.deltaS` on a frame path boxes a double.
- **Only the page reads the URL** (owner). `pages/_page-params.ts` `readPageParams(location)` is the one read;
  `pages/_page.ts` `createPage(window)` is what anything may ask of the address bar (`replace`, `shareRoom`,
  `writeScene`, `onHide`, `search`, `hash`). A new switch is a field of `MatchDebugParams` (`scenes/params.ts`), read
  in `_page-params.ts`, narrowed in `resolve.ts`. No `location`, `URLSearchParams` or `history` below the page.
- **The debug seam's shape is pinned** (`e2e/match-seam.ts`, checked first in the match group). A child that changes
  it edits that list in the same commit and says why.
- **`--mode restart --reload`** loads the match three times through `loadScene` and gates the counters a scene owns
  (`e2e/mvp.ts` `SCENE_OWNED`); GPU memory is printed, not gated, until T-390 (a reload leaves about 9 textures and 3
  geometries: the match's `dispose` never released what disposing the renderer used to free).
- **Deferred, each written into its task:** `engine/viewport.ts` (T-385); the Inspector attach and uniform tracker in
  the body (T-393); the `DEV` gate around the match page in `shell/Game.tsx` (T-392, owner Q17); a failed first
  `startMatch` not freeing the sim session (T-380, its rule 1).
- **Fixed oracles** for later closing passes: `work/t379/oracle/` (98 mutants), `work/t378/oracle/` (re-anchored,
  83), `work/t367/oracle/` (re-anchored; its `command.txt` passes several paths to one `--paths`, which the runner
  refuses: use one `--paths` per path), `work/t395/oracle/`, `work/t397/oracle/`.

## Owner rules and decisions given this session

1. **Only the page reads the URL.** In `shell.md` "The page URL", `engine-and-scene.md` "The page", and memory. The app
   is a static build, where Astro frontmatter cannot see the query, so the page's island calls the reader; say so if
   server-side Astro is wanted instead.
2. **Versions:** stamp the local time and nothing more (T-399).
3. **Allocation:** one optimization task of its own, [T-400](../tasks/done/T-400-zero-per-frame-allocation.md), outside
   T-360.
4. **T-360 is done when the orchestrator says so.** It closes when T-380 to T-393 are done and the closing suites pass
   on one key, with its own allocation sites gone and none added, and every engine spec page whose code it built has
   `## Covers`. T-371, T-394, T-398 and T-400 follow as their own tasks.
5. `main` may be pushed; the `apps/game/turbo-*.cfg` files were deleted.

## How the next session works (owner, 2026-11-18)

Past parallel sessions (`2026-11-09-orchestrator-parallel-t132-t180.md`, the T-223 map sessions of 2026-11-12, the
allocation close-out of 2026-11-17) ran up to four workers at once, each on write paths no other worker touched, with
one batched validator for the tasks that finished together. They stalled when hunks interleaved in
`renderer/match-engine.ts`. Phase C cuts that one file, so:

1. **Scoped worktrees for the work, not only for validators.** One Sonnet `re-analyst` per task, each in its own
   scope-only worktree (`python3 work/par/worktree.py add <task> --paths apps/game packages/graphics-presets --link`
   plus every path in `work/par/e2e-links.txt` as separate arguments; check `ls work/wt/<task>/work`). Workers never
   touch the main tree or git. The orchestrator brings a finished worktree's diff into the main tree under
   `flock -x work/.tree.lock` (`git -C work/wt/<task> diff HEAD --binary` and its untracked files, applied with
   `git apply --3way`), resolves the `match-engine.ts` overlaps, and commits.
2. **Waves follow the split plan's order** (T-370 "Children"): wave 1 T-380 (sim loop), T-389 (world boot), T-391
   (levers); wave 2 T-381, T-382; wave 3 T-383, T-384, T-385, T-388; then T-386, T-387. Batch boundary B3 after
   T-389's wave is in and the rest of C is done. Phase D (T-390 to T-393) the same way where its tasks do not chain;
   `renderer/match-engine.ts` is deleted in T-393; B4.
3. **Prepared for wave 1, not started:** the common worker brief `work/par/phase-c-brief.md` and the rule lists
   `work/t380/oracle/rules.md`, `work/t389/oracle/rules.md`, `work/t391/oracle/rules.md` (what each task's tests must
   pin; the batch validator draws its mutants from them). A worker's brief is the common file plus its task file and
   its rule list. The task files still say "Agent: main loop" and cite line numbers of the file before T-379: workers
   locate by content.
4. **One validator per batch, not per task:** a single `re-architect` runs every task's list through `tooling/mutate`
   and gives one verdict per task; a second pass only for a task that failed. Mutant runs at 2 shards while browser
   suites run (two runs were killed for memory at 4).
5. **Move-only commits need no validator:** typecheck, lint, the same test count and one browser smoke, checked by
   the orchestrator; the batch validator reads the diff.
6. **Full suites only at B3 and B4**, in a `--clean` worktree, each suite its own background job
   (`work/orch-1118/b2-suite.sh` is the shape), the allocation baseline taken once per batch.

## Test, oracle and golden changes this session, and why

- T-377: `debug/dev-inspector.test.ts` follows the moved import. The "no kit import from `renderer/`" list was
  extended (water modules: T-389; `dev-assets.ts`: T-392; five tests).
- T-395 and T-399: `e2e/versions.ts` follows the dated form (cases 1b, 1d; versions whose text and number order
  disagree).
- T-397: 16 integration tests drive the built binary.
- T-367: new `e2e/net-versions.ts`. Replay format `VERSION` 2; no sim value or state hash changed.
- T-378: the singleton tests pass choices as arguments; a non-numeric `seed`, `idle`, `shots` or `lag` is refused by
  `resolve`.
- T-379: new `engine.test.ts`, `scene.test.ts`, `registry.test.ts`, `pages/_page*.test.ts`; `resolve`,
  `select-transport`, `room`, `world-fog` and `uniform-groups` tests follow the new shapes; three source-pinning tests
  follow the new text; e2e gains the seam-shape check and `--mode restart --reload`.
- No golden or tolerance changed.

## Main loop versus delegated (this session)

| Kind      | Children                   | Attempts             | First-pass validations |
| --------- | -------------------------- | -------------------- | ---------------------- |
| Main loop | T-377, T-378, T-379        | 2, 2, 2              | 0/3                    |
| Delegated | T-397, T-395, T-367, T-399 | 2 (resumed), 3, 2, 1 | 1/3 (T-399)            |

Running totals with the last session: first-pass validations 0/6 main loop, 2/6 delegated. First passes failed on
test strength and document lines far more than on wrong code. Real defects caught: a wrong "Serving" rule (T-395),
the room fragment passed to a log call (T-367), a reducer unlike the engine it replaces (T-378), and in T-379 a
tracker never undone, a failed boot that no longer freed its GPU resources, and (found by B2, not by a validator) a
frame-loop getter that allocated. That is why the next session states each task's rules before the work, validates
per batch, and keeps the suites at the boundaries.

## Tooling notes

- `work/par/worktree.py`: `--clean` (HEAD alone, HEAD's lockfiles), an empty `--paths` means the same, and repeated
  `--link`, `--paths` and `--copy` flags accumulate.
- zsh does not split an unquoted variable, and the Bash hook rewrites `${...}` in a command line and in heredocs to
  empty text: pass lists as separate arguments, put multi-step checks in a script file
  (`work/orch-1118/t379-checks4.sh`), and write files that contain template literals with the Write tool. Five runs and
  one file were lost to this.
- A validator that runs while a worker edits the same tree can see a half-edited state: rerun on the final files
  before believing a cross-task failure.
- `agent-browser` is at `apps/game/node_modules/.bin/agent-browser`, not on the shell's PATH
  (`renderer/loaded-world.test.ts` fails in a plain `bun test` for that reason). The owner's dev server on port 4321
  serves the main tree; do not start a second one, and do not edit app files while a browser run uses the main tree.
- An old `lint-staged automatic backup` stash predates this session and was left alone.

## Next

1. Phase C, when the owner says go: wave 1 (T-380, T-389, T-391) from the prepared brief and rule lists.
2. Waves 2 and 3, T-386, T-387; B3. Phase D; B4; Covers on every engine spec page T-360 built; close T-360.
3. Outside T-360: T-371, T-394, T-398, T-400.
