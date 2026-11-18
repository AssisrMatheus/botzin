# Handoff 2026-11-18: engine refactor (T-360), session 7

> **Status:** Session note. Follows [`2026-11-18-engine-refactor-6.md`](2026-11-18-engine-refactor-6.md). Orchestrator
> loop for T-360, Phases C and D, run in parallel at the owner's request (scope-only worktrees, `botzin.slice`, big e2e
> runs batched). **Phase C is complete in `main` and B3 passed; T-390 and T-392 (Phase D) are committed; the owner
> paused the session before the validators' verdicts and before T-393.** The allocation question is with the owner.

## State at the end

Nothing runs: every agent was stopped, no mutant run, harness or dev server of this session is left
(`ps` checked), and every worktree this session made under `work/wt/` is removed. The tree is clean after this note's
commit, and `main` is pushed. `renderer/match-engine.ts` is about 1,950 lines.

## What landed

| Task         | Commits         | State                                                                                                |
| ------------ | --------------- | ---------------------------------------------------------------------------------------------------- |
| T-387        | `152fc8d`       | committed; validation 1 partial (98/120 killed, 22 survivors unjudged)                               |
| T-384, T-386 | fixes `66f6d6c` | validation 1 FAIL (test gaps), fixed; validation 2 mutants all killed or equivalent, no verdict line |
| T-390        | `48c6a49`       | committed; validation not started (V3 was stopped at once)                                           |
| T-392        | `e8c6b88`       | committed; validation not started                                                                    |
| T-393        | none            | not started (its worker was stopped while reading the body; no diff kept)                            |

- **T-387** (audio split): `engine/audio-context.ts` (the one context on the first gesture; engine disposal closes it
  after the scene and the GPU cache, before the loop), `render-kit/audio/` (voice pool, cap 64, 16 prebuilt; listener
  binding; sound player), `scenes/match/audio.ts` and `scenes/match/audio/` (what reads the sim). `src/audio/` is gone.
  Master and channel volumes stay folded into each sound's gain (rule 3 allows it). Accepted behaviour change: the
  listener writes all six pose params on its first pose, because the context outlives a scene (audio.md "Today").
  Audio allocation fell from 84.4 to 25.1 B/frame (`handleTick` 35.3 to 1.7 on the worker's run).
- **T-390** (shape templates in the GPU content cache): the engine owns one cache (`context.gpu`); templates lease a
  lighting-free shape source keyed by URL (`HYPOTHESIS` until bundle hashes exist) and each scene clones it with its
  own lighting. **The reload leak is fixed**: B3 had textures 74 | 82 | 90 | 98 and geometries 101 | 104 | 107 | 110
  over three reloads; on `48c6a49` every counter is flat and `--mode restart --reload` gates them after a cache flush
  (`work/orch-1118b/t390m-reload.out`). The leak was mostly outside the templates: scene-object models, foliage, decal
  and aid textures, flare and smoke maps, the shadow bitmap.
- **T-392** (a released sim checked; dev assets index): `loadSimFiles(map, sim)` reads a released `release.json`, fits
  the ABI (a dev build skips the clients list, Q2) and hashes every file before use; an `IntegrityError` naming the
  file stops the scene before tick 0. `/__dev/assets/dev/index.json` is served and checked at boot. `dev-assets.ts`
  moved to `engine/assets/`. `Game.tsx` reaches the match in every build (Q17). The local CDN gained sim
  `2026-11-18-15.31.43` (frame layout 2, world_1). On the merged tree `e2e/versions.ts` passes 26 checks; in a
  worktree its four CDN cases fail only because `work/cdn` is a link that resolves outside the worktree's `work/`.

## Batch boundary B3 (PASS)

Clean worktree at `66f6d6c` (Phase C complete), real GPU, one key `66f6d6c-bf95c8bd9381ab61`
(`work/orch-1118b/b3-*.out`, profiles in `work/orch-1118b/b3-allocation/`): **Classic 10/10, MVP 7/7, levers PASS,
`--mode restart` PASS, `--mode restart --reload` PASS, test:e2e 232 pass and 2 fail, both `[dev] allocation`** (real
clock 122 unaccepted sites, B2 127; manual clock 1, B2 2). Detail in T-370's attempt log.

## Questions for the owner

1. **Allocation at B3 (asked, not answered).** The body's real-clock sites were 198.2 B/frame at B2 (`frameCamera`
   82.6, `weaponModelFor` 46.8, `draw` 24.1, `stepEntity` 23.2, `frame` 10.3, `sceneView` 10.3, `onTick` 0.9) and are
   192.5 at B3 (`driver.ts place` 145.0, `match-engine.ts frame` 25.9, `driver.ts stepEntity` 20.7, `createEntity`
   0.9). Manual clock: B2 61.6 (`weaponModelFor`, `frame`), B3 114.4 (`camera-rig.ts sample`). P1, P4 and P7 sites
   are gone; P3's and P6's coded causes are removed but `frame` (25.9) and `advanceBlock` + `stepOnce` (23.4) remain.
   All port sites 888.2 to 912.6, the growth in `shell/` React HUD code. Tool: `work/orch-1118b/body-sites.py`. The
   orchestrator recommends the residue be T-400's. T-393's rule 8 is judged by this answer.
2. **GPU memory per reload: answered by evidence.** Same harness: B2 +9 textures and +3 geometries per reload, B3 +8 and
   +3, so the earlier "74 to 98" was B2's leak, not a new one. T-390 makes them flat and B4 gates it.
3. **T-393's render-scale cap (pending the work).** Its worker moves the cap to `activate` (Q10) only if the warm-up
   keeps its sizes; otherwise the choice comes to the owner.

## Next

1. **Rerun validator V2** (brief `work/par/validator-v2.md`). Its pinned root `work/wt/val-v2/` was removed: recreate
   it at `66f6d6c` (`worktree.py add` checks out HEAD only, so give it a commit argument or make the worktree with
   `git worktree add --detach` plus the same sparse scope and links). T-384's and T-386's pass-2 mutant results exist
   (`run-2.log`, both PASS); the validator only adds its diff review and verdict lines. T-387 needs its six unrun
   mutants and the 22 survivors judged, then likely one fix worker and a second pass.
2. **Validator V3** for T-390 and T-392 (brief `work/par/validator-v3.md`, pinned root at `e8c6b88`, recreated the
   same way). Not started.
3. **T-393** in a scope-only worktree from HEAD (the brief is in this session's transcript shape: phase-c-brief, the
   task file with its three notes, `work/t393/oracle/rules.md`). About 28 files mention `match-engine`; five
   source-order tests read it and must become scene unit tests.
4. **B4** in a clean worktree, the six suites on one key; `--mode restart --reload` now gates GPU memory.
5. Covers on every engine spec page T-360 built; close T-360. Outside T-360: T-371, T-394, T-398, T-400.

## Test, oracle and golden changes this session, and why

- No golden, tolerance or sim value changed.
- Rule lists corrected before the work: T-387 rules 3 and 5 (today's body has one gain per sound and no voice cap).
  New rule lists `work/t390/`, `t392/`, `t393/oracle/rules.md`, each checked against its spec pages.
- `e2e/mvp.ts` (T-390): the reload check gates the renderer's memory counters after a GPU cache flush.
- `e2e/versions.ts`, `e2e/astro.e2e.config.mjs` (T-392): the released-sim, corrupted-copy and broken-dev-index cases.
- Validation 1 fixes (`66f6d6c`): source-order tests `renderer/match-engine.wiring.test.ts`,
  `scenes/match/singlecannon-effects.wiring.test.ts`, kit-imports tests for `render-kit/effects/` and
  `render-kit/world/`; T-387 and T-392 added `audio-wiring.test.ts` and `match-wiring.test.ts` of the same kind.
- `engine.test.ts` pins engine disposal: scene, GPU cache, audio context, loop, KTX2 loader, renderer.

## Main loop versus delegated

Workers (Sonnet `re-analyst`, scope-only worktrees): T-387, T-390, T-392, the T-384/T-386 fix pass, T-393 (stopped).
Validators (`re-architect`): V1 (T-384, T-386), V2 and V3 (stopped). The orchestrator applied every doc patch, merged
and resolved the conflicts (`engine.ts` disposal order, `MatchContext`, a `world.ts` import), ran the merged-tree
checks, B3 and the allocation comparison, and committed.

| Task  | Attempts | Validation                                                           |
| ----- | -------- | -------------------------------------------------------------------- |
| T-384 | 2        | pass 1 FAIL (5 test gaps), pass 2 mutants PASS, no verdict line      |
| T-386 | 2        | pass 1 FAIL (30 test gaps, body calls), pass 2 mutants PASS, no line |
| T-387 | 1        | pass 1 partial (22 survivors unjudged)                               |
| T-390 | 1        | not started                                                          |
| T-392 | 1        | not started                                                          |

## What to do differently

- **Pin the validator's root.** `tooling/mutate --root <worktree at a commit>` let V2 run while the main tree took
  three more merges; the old rule "hold the main tree still" is no longer needed when every validator gets its own
  pinned worktree.
- **Reuse a baseline across workers.** Workers started at the same HEAD share a run-record key; one `--mode allocation`
  baseline served three workers. Tell workers where it is before they start one, and never let them reverse their
  diff with git to make one.
- **A worker's records go stale on its last edit.** T-392 reported READY with runs older than its final edits; ask for
  the run on the final tree in the brief, not after.
- **`bun lint` is stricter than eslint** (JSDoc descriptions on function properties): put `bun lint --no-script` in
  worker briefs, or the pre-commit hook refuses the merge.
- **Worktrees from `worktree.py --clean` take about 670 MB** (node_modules); remove them as soon as their job ends.
