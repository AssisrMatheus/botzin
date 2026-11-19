# Handoff 2026-11-18: engine refactor (T-360), session 8

> **Status:** Session note. Follows [`2026-11-18-engine-refactor-7.md`](2026-11-18-engine-refactor-7.md). Orchestrator
> loop: validators V2 to V6, T-393, batch boundary B4. **T-370 (the match as a scene) is done**: every child validated,
> `renderer/match-engine.ts` deleted, B4 PASS. T-360 stays open on T-371, T-394 and T-398 (out of this job).

## State at the end

Nothing runs: every agent finished, no harness, dev server or preview daemon of this session is left, and every
worktree under `work/wt/` is removed. The tree is clean after this note's commit, and `main` is pushed.

## What landed

| Task  | Commits                         | Validation                                                                                  |
| ----- | ------------------------------- | ------------------------------------------------------------------------------------------- |
| T-384 | (earlier) `66f6d6c`             | V2 PASS (2nd pass), done                                                                    |
| T-386 | (earlier) `66f6d6c`, `6039689`  | V2 FAIL on one test name, V5 PASS (the renamed scene test), done                            |
| T-387 | `6fce52e`, `2574738`            | V2 FAIL (19 test gaps), Codex fix, V4 PASS, V5 B05/B12 KILLED, done                         |
| T-390 | `2a1dcfa`                       | V3 FAIL (4 test gaps), Codex fix, V4 PASS, done                                             |
| T-392 | `2a1dcfa`, `b64623d`, `2c0ff07` | V3 FAIL (1 test gap), Codex fix, V4 PASS, done; two production leaks it exposed fixed later |
| T-393 | `6039689`, `451fbd5`, `7c76ffa` | V5 FAIL (29 wiring gaps), worker attempt 2, V6 PASS, done                                   |
| T-370 | (parent)                        | done: every child validated, B4 PASS                                                        |
| T-401 | filed                           | the GPU cache keyed by the bundle's content hash (V3 finding 7)                             |

Main-loop fixes: `b64623d` (`world.ts` debug imports fold out of production), `2c0ff07` (`loadDebugParts` returns
nothing in production; the production `?match` checks follow Q17), `a172e9f` (slice limits), and the validators'
small test findings (`2574738`, `7c76ffa`).

## Batch boundary B4 (PASS)

Clean worktree at `2c0ff07`, real GPU, one key `2c0ff07-bf95c8bd9381ab61` (`work/orch-1118c/b4-*.out`): **Classic
10/10, MVP 7/7, levers PASS, `--mode restart --strict` PASS, `--mode restart --reload --strict` PASS (GPU counters
flat), test:e2e 232 ok and 2 FAIL, both `[dev] allocation`** (the residue the owner put on T-400). `7c76ffa` after it
changes a comment, a test regex and a spec line only.

Two earlier B4 runs were superseded: on `6039689` levers failed (`planted-leak` in the production bundle), and on
`b64623d` the preview group failed. Both came from T-392 making the match reachable in production (Q17):

- `scenes/match/world.ts` and `scenes/match/scene.ts` gated debug-only dynamic imports on runtime values
  (`inputs.debugBuild ?? DEBUG_BUILD`, `debugPerformance`), which never fold at build time, so the tone grade, the
  planted leak, the debug seam, the GPU timing and the Inspector (with `TSLGraphEditor`) shipped as production chunks.
  Both now test `import.meta.env.MODE` first, which Vite replaces statically: 23 production files went to 15.
- Four production checks (`e2e/run.ts` gate check, `camera.ts`, `pose.ts`, `inspector.ts`) opened `?match` and waited
  for `ready`; production now stops at the match's boot with its reason. They wait for the page to settle, and the gate
  check now requires status `error`, the failure message, no seam, no panel and nothing under `/__dev/` served
  (INV-ORIGINALS-005; the retired INV-ORIGINALS-002 citation replaced). Bisected: `48c6a49` PASS, `e8c6b88` FAIL.

## Owner decisions this session

- **B3 allocation:** the body's ~190 B/frame residue is T-400's; T-393 rule 8 checked only growth and new sites.
- **Render-scale cap (T-393 Q-A):** stays in `create`, before the warm-up (Q10 amended for the match).
- **botzin.slice:** 20 GB soft, 22 GB hard (`AGENTS.md`, the hooks).

## Test, oracle and golden changes, and why

- No golden, tolerance or sim value changed.
- Production preview checks follow Q17 (above). The `?match` gate check's name changed to "production build ?match
  stops at boot (no original or converted file can be reached)".
- Source-order tests that read `match-engine.ts` became unit tests of `scenes/match/scene.compose.test.ts`,
  `warm-up.test.ts`, `frame.test.ts`, `tick-fanout.test.ts`, `activation.test.ts`, `teardown.test.ts`.
- `mission-warning.test.ts` resolves its module from its own file (it failed from the repo root);
  `render-kit/audio/listener.test.ts` counts the up vector's writes; `dev-inspector.test.ts` refuses a wrapped import.
- Mutation oracles: T-387 A15 rewritten once for T-390's `gpu.dispose()` line (same meaning); T-387 B05/B12 moved to
  `scene.ts`; T-393 gained V6 mutants for the production return, pinned by a bundle scan (`work/t393/oracle/`).

## Main loop versus delegated

| Work                                                                               | Who                                         |
| ---------------------------------------------------------------------------------- | ------------------------------------------- |
| T-393 attempts 1 and 2                                                             | Sonnet re-analyst (same agent, continued)   |
| T-387 fix; T-390 and T-392 fix                                                     | Codex re-analyst (`t-387-fix`, `t-390-fix`) |
| T-393 docs patch (13 specs)                                                        | Sonnet re-analyst                           |
| Validators V2 to V6                                                                | Opus re-architect, pinned roots             |
| Merges, levers and preview diagnosis and fixes, the validators' small findings, B4 | main loop                                   |

## Next

1. T-360 stays open: T-371 (warm-up and decode measured), T-394 (effect and sound trigger queues), T-398 (validator
   checks the replay's sim version) are its open children; then its final-tree oracle with the local-CDN match.
2. T-360 Done when "every page of the engine series has its `## Covers`": `principles.md`, `patterns.md`,
   `elm-architecture.md`, `koota.md` and `picking.md` have none (design pages and an unbuilt one). Recommendation to the
   owner: exempt the four design pages, and give `picking.md` its Covers when picking is built.
3. T-400 (allocation residue), T-401 (cache key by content hash), T-371.

## What to do differently

- **Run a production preview check whenever a change makes code reachable in production.** T-392's merged-tree
  checks ran `e2e/versions.ts` and Classic but not `--mode preview` or levers, and two production leaks waited for B4.
- **A debug-only dynamic import needs a gate the build folds.** `DEBUG_BUILD` imported from another module and runtime
  flags do not fold; test `import.meta.env.MODE` (or `DEV`) in the same expression.
- **Two harness runs in one tree share `dist/`.** Levers and preview (or e2e) both rebuild it: run them one after the
  other in a tree.
- **run-record reuses a failed record on the same key.** To rerun a flaky check without a code change, use a new suite
  name.
- **Save every validator reply to a file** (`work/par/val-*/verdict.md`); the V2 findings had to be rebuilt from
  the conversation.
- **`work/par/worktree.py --rev <commit>`** makes pinned validator roots; `work/t-183` is in `e2e-links.txt` now.
