# Handoff 2026-11-18: engine refactor (T-360), session 5

> **Status:** Session note. Follows [`2026-11-18-engine-refactor-5.md`](2026-11-18-engine-refactor-5.md). Orchestrator
> loop for T-360, Phase C. **Nine of Phase C's ten children are committed and eight are validated and closed; the
> owner asked to wind down before T-387, the last batch validation and batch boundary B3.** Phase D is not started.

## State at the end

Nothing runs: no agent, no harness, no mutant run. The tree is clean and `main` is pushed. No worktree is left under
`work/wt/`. `renderer/match-engine.ts` is 1,939 lines (3,599 at the start of the session).

## What landed

| Task  | Commits                                  | State                                                                   |
| ----- | ---------------------------------------- | ----------------------------------------------------------------------- |
| T-391 | `0de3341`, tests `80376ad`               | done: Validation 2 PASS (19/22, one equivalent, two browser-pinned)     |
| T-389 | `cd6a435`, tests `80376ad`, `69522ce`    | done: closed by the owner on the orchestrator's check (`0475bda`)       |
| T-380 | `57825d0`, tests `80376ad`               | done: Validation 2 PASS (39/42, three equivalent)                       |
| T-381 | `a6b3fcb`, fixes `52eeabc`, `0a4a8bf`    | done: closed by the owner on the orchestrator's check                   |
| T-382 | `ad8d1ce`, tests `52eeabc`               | done: Validation 2 PASS (81/83, two equivalent) (`c8c03a6`)             |
| T-383 | `fe97f90`                                | done: Validation 1 PASS (41/46, five equivalent) (`553e97e`)            |
| T-385 | `492b8ba`, fix `be46cff`, test `d052207` | done: closed by the owner on the orchestrator's check                   |
| T-388 | `95dcfc4`, tests `be46cff`               | done: Validation 2 PASS (49/51, two equivalent) (`d5eebf3`)             |
| T-384 | `ebadefa`                                | committed, **not validated** (rules `work/t384/oracle/rules.md`)        |
| T-386 | `1cc010b`                                | committed, **not validated** (rules `work/t386/oracle/rules.md`)        |
| T-387 | none                                     | **not started**; its rule list is written (`work/t387/oracle/rules.md`) |

What each cut out of the body: the sim loop (`scenes/match/sim/sim-loop.ts`), the world and the boot files
(`scenes/match/world.ts`, `world/`, `sim/sim-files.ts`), the lever binding (`scenes/match/match-params.ts`), the net
session (`net/net-session.ts`), the entity driver (`driver.ts`), the sequence choice (`animation-driver.ts`,
`render-kit/animation/bot-pose.ts`), the camera rig and the engine's viewport (`camera-rig.ts`, `engine/viewport.ts`,
`scenes/match/render-scale-cap.ts`), the HUD and overlays (`hud.ts`, `hud/`), object pools
(`render-kit/pools/object-pool.ts`), and the effects split (`render-kit/effects/`, `scenes/match/effect-triggers.ts`).
Each has its section and `## Covers` entry in `docs/specs/game/scenes/match.md` or its engine page.

## Owner decisions this session

1. **T-389** failed its second pass on test isolation only (two test files restored a mocked module with the patched
   object). Closed on the orchestrator's check: the fix is `69522ce`, verified with the validator's own probe.
2. **T-381** failed its second pass: the body's two reports to the net session were pinned by no test, and `observe()`
   allocated per frame after a failure. The owner chose the validator's fix, order change included: the session
   observes its own loop (after its four failures and at the end of each pump run), so the active-match record is
   cleared after the failure's log line and `renderer/failed` event, where the old body cleared it first. Known
   difference, debug only: a halted pump reports nothing, so under the manual clock a networked match that ends is not
   reported by the pump.
3. **T-385** failed its second pass: three body call sites of the render-scale cap were pinned by no test. The owner
   chose a source-order test (`render-scale-cap.test.ts` reads `match-engine.ts`), closed on the orchestrator's check.
4. **Render-scale cap timing:** set at create until T-393, because the warm-up runs inside the body; this departs from
   Q10's "on `activate`", `engine-and-scene.md` says so, and T-393 carries the follow-up.

## Questions for the owner

1. **Allocation: the body's sites move, the bytes stay.** B3's bar is "T-360's own sites (P1, P3, P4, P6) gone, none
   added". By site name most are gone; by bytes they are not. The body's real-clock sites sum to about 200 B/frame
   before and after Phase C: B2 had `frameCamera` 82.6, `weaponModelFor` 46.8, `draw` 24.1, `stepEntity` 23.2, `frame`
   10.3, `sceneView` 10.3 (197); the tree after T-388 had `driver.ts place` 162.9, `stepEntity` 29.3, `frame` 7.8 (200)
   (`work/t-360/alloc/wave3-merged-allocation.out`; every sample is the profiler's 516 B unit). The coded causes were
   removed (the per-call closure of P1, the `stats()` object of P3, the boxed arguments of P4, the shared `{ ms }` of
   P6), but the remaining source is not identified. `HYPOTHESIS`: double temporaries boxed below V8's optimising tier.
   T-380's `advanceBlock` (12.9) and `stepOnce` (9.6) sites are the same kind. Decide whether this residue is T-400's,
   so B3 can pass on "the coded causes are gone and no new allocating code was added", or whether T-360 must find it.
2. **GPU memory per reload.** A `--mode restart --reload` run on the fix worktree for T-385 passed but printed
   textures 74 to 98 and geometries 101 to 110 over two reloads; B2 recorded about 9 textures and 3 geometries per
   reload. Not compared against the tree before the fix. Compare at B3; T-390 owns the release, and B4 gates it.

## Next

1. **T-387** (audio split): one Sonnet `re-analyst` in a scope-only worktree, from `work/par/phase-c-brief.md`, its task
   file and `work/t387/oracle/rules.md`. It depends on T-386's placement of `water-volume.ts`.
2. **One batch validator for T-384, T-386 and T-387** (brief shape: `work/par/validator-w3.md`). A second pass only for
   a task that fails; a second failure goes to the owner.
3. **Batch boundary B3** in a `worktree.py add b3 --clean` worktree, each suite its own background job
   (`work/orch-1118/b2-suite.sh` is the shape): test:e2e, Classic, MVP, levers, `--mode restart`,
   `--mode restart --reload`, on one key. Put question 1 to the owner with B3's allocation record.
4. **Phase D:** write the rule lists for T-390, T-392 and T-393 first. T-393 deletes `renderer/match-engine.ts` and
   carries two notes from this session (the cap's timing, and the body wiring now pinned by a source test). B4.
5. Covers on every engine spec page T-360 built; close T-360. Outside T-360: T-371, T-394, T-398, T-400.

## Test, oracle and golden changes this session, and why

- No golden, tolerance or sim value changed.
- New test files beside each new module (`sim-loop`, `sim-files`, `world`, `match-params`, `net-session`, `driver`,
  `animation-driver.pose`, `bot-pose`, `kit-imports`, `camera-rig` additions, `viewport`, `render-scale-cap`, `hud`,
  `object-pool`, `effect-triggers`), each strengthened after its validation (the findings are in
  `work/par/val-w1/findings.md`, `val-w2/findings.md`, `val-w3/findings.md`).
- Kit tests that needed scene data were split so no kit test imports `scenes/`: `mission-wall-eye.test.ts`,
  `world-effects.test.ts`, `hud/nameplate-rules.test.ts`, and six effects tests moved to `scenes/match/data/`.
- e2e files follow moved paths only: `classic.ts` rows 5 and 8 and one comment, `allocation-sites.ts` keys and reason
  texts, `allocation-profile.test.ts` URLs, `hot-reload.ts`, `materials.ts`.
- Rule lists corrected on the workers' evidence before validation: T-381 rule 8 (a failed link keeps the link and
  pump running, as the body did), T-388 rule 2 (the aid uploads every tick, as the body did), T-384 rule 1 (reset on
  release, as pools.md says).
- Fixed mutation oracles for later closing passes: `work/t380/`, `t381/` (`mutants.close.json` is the list for the
  final source), `t382/`, `t383/`, `t385/` (`mutants.fix.json` too), `t388/`, `t389/`, `t391/`, each under `oracle/`.

## Main loop versus delegated (this session)

Every child was delegated to a Sonnet `re-analyst` in a scope-only worktree; the orchestrator merged, resolved the
overlaps in `match-engine.ts` and `driver.ts`, ran the merged-tree checks and committed.

| Child | Attempts | Validation                                                 |
| ----- | -------- | ---------------------------------------------------------- |
| T-380 | 1        | pass 1 FAIL (tests), pass 2 PASS                           |
| T-389 | 1        | pass 1 FAIL (tests), pass 2 FAIL (test isolation), owner   |
| T-391 | 1        | pass 1 FAIL (tests), pass 2 PASS                           |
| T-381 | 2        | pass 1 FAIL, pass 2 FAIL (unpinned body calls), owner      |
| T-382 | 1        | pass 1 FAIL (tests), pass 2 PASS                           |
| T-383 | 1        | pass 1 PASS                                                |
| T-385 | 1        | pass 1 FAIL (tests, one defect), pass 2 FAIL (body), owner |
| T-388 | 1        | pass 1 FAIL (tests), pass 2 PASS (worker restarted once)   |

First-pass validations: 1/8. Real defects the validators caught: the active-match record never cleared on a
networked stop or game over when the body's calls go (T-381), and the render-scale cap left on the engine by an
aborted transition (T-385). Everything else was test strength.

## What to do differently

- **A first-pass FAIL is nearly always a loose test.** Telling workers to hand-mutate every rule before reporting
  (added to the common brief after wave 1) cut the survivors per task but did not get a first pass; the validator
  draws mutants the worker did not think of. Budget two passes per batch.
- **Body call sites cannot be unit-tested.** Both second-pass failures of waves 2 and 3 were mutants on lines of
  `match-engine.ts` that call a new, well-tested module. Either move the call into the module so the body has nothing
  to delete (T-381), or pin it with a source-order test until T-393 (T-385). Say which in the brief.
- **Hold the main tree still while a validator runs**, and merge the next task only after its verdict: the oracles
  anchor mutants on source text.
- **Allocation sites name functions, and the samples are 516 B units.** Compare totals per area before chasing a site
  that "appeared"; T-388's worker spent seven runs on a re-attributed site.

## Tooling notes

- `work/orch-1118/merge.py <task>` brings a worktree's diff and its new files into the main tree (`--check` for a dry
  run); `unmerge.py <task>` takes it back out. Conflicts were always import blocks plus one or two body regions.
- Do not chain a commit and the next merge in one command: a commit refused by the commit-msg hook (a missing
  `Spec-unchanged:` line, a subject over 100 characters or in sentence case) let the next merge run on a dirty tree
  twice. Commit, read the result, then merge.
- The commit-msg hook wants every spec whose `## Covers` lists a touched file updated or waived, test files included.
- An agent stopped by the owner cannot be resumed with SendMessage; a new agent starts from a clean worktree.
- Workers leave monitors behind that wake the session after they report; stop a finished worker with TaskStop.
- `mock.module` in Bun patches the module object in place: restore with a copy of the exports taken before mocking.
- The oracle runners are `work/par/val-w2/run.sh <task> <n>` and `work/par/val-w3/run-mut.sh <number> <n>` (run them
  with `bash`; zsh does not split the `$(cat ...)` argument files).
