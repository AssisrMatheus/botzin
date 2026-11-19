# T-360: Engine, scenes, assets and versions (ADR 0031, ADR 0032)

- **Goal:** G1, G4, G5
- **Agent:** orchestrator: main loop for the chained children, re-analyst for the self-contained ones (see Execution)
- **Oracle:** PASS when every child below is done (each passes its own oracle) and, on the final tree, every suite
  (`test:e2e`, Classic, MVP, levers) passes on one key on the real GPU with the allocation gate at zero per-frame
  allocation, and the match loads and plays from the local CDN (`work/cdn/`) with released versions, not `dev`.
- **Attempts:** 1/3
- **Depends on:** none (ADR 0031 and ADR 0032 accepted with changes after the independent review, 2026-11-17)

## Objective

Build the design of the engine series ([`specs/game/engine/`](../../specs/game/engine/index.md)) and the release versions
([`specs/release/versions.md`](../../specs/release/versions.md)): one engine per page, self-managing scenes, versioned asset bundles served from a
local CDN directory, and the match as the first scene. Owner request, 2026-11-17.

## Children

| Task                                                      | What                                                                              | Depends on                        |
| --------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------- |
| [T-361](T-361-engine-core.md)                             | Engine core: store, disposer, event bus, frame loop                               | none                              |
| [T-362](T-362-scene-manager.md)                           | Scene manager, registry, params and navigation                                    | T-361                             |
| [T-363](T-363-asset-bundles-pack.md)                      | Asset bundles: schemas, manifests and an assets index from asset-pack             | none                              |
| [T-364](T-364-asset-runtime-scope.md)                     | Asset runtime and scene asset scope                                               | T-361, T-363                      |
| [T-365](T-365-release-tool-local-cdn.md)                  | Release files and the local CDN                                                   | T-363                             |
| [T-366](T-366-client-versions.md)                         | Versions in the client: pins, ABI check, active-match record, reload              | T-362, T-365                      |
| [T-367](T-367-versions-on-the-wire.md)                    | Versions on the wire: hello, room settings, start record, replay header           | T-366                             |
| [T-368](T-368-render-kit-extraction.md)                   | Render kit: render stack, shape templates and views, world views                  | T-364                             |
| [T-369](T-369-animation-kit.md)                           | Animation kit: shared shape data, pose state, sampler with transitions and blends | T-368                             |
| [T-370](../done/T-370-match-scene.md)                     | The match as a scene                                                              | T-362, T-364, T-366, T-368, T-369 |
| [T-371](../open/T-371-warm-up-and-decode-measurements.md) | Shader warm-up and audio decode before the first gesture, measured                | T-370                             |
| [T-372](T-372-sim-from-derived-documents.md)              | The match feeds the sim the derived documents, never the original files           | none                              |

Not filed yet: the customisation and menu scenes. Each needs its own scene spec (its params, state and driver) first.

## Execution

Main loop first ([`agent-loop.md`](../../architecture/agent-loop.md#main-loop-first)): the session does the work that
shares its context and delegates the rest.

| Who                                | Children                   | Why                                                                                                                                                                |
| ---------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Main loop, in order                | T-361, T-362, T-364, T-366 | One chain in `engine/`: each builds on the last one's types and context (store, scope, assets, versions at boot)                                                   |
| Main loop, in order                | T-368, T-369, T-370        | One chain over `match-engine.ts` and `renderer/`: the same files and data, each feeding the next. Splitting them would hand off the same large context three times |
| re-analyst, in parallel            | T-363, T-365               | Rust tools with clean interfaces and their own oracles (`asset-pack`, the release tool); the main loop needs only their output                                     |
| re-analyst, in parallel            | T-372, T-367               | Self-contained: the sim's inputs, and message fields in `packages/transport`                                                                                       |
| re-analyst                         | T-371                      | Real-GPU measurement runs whose logs would flood the main context                                                                                                  |
| re-architect (Opus), fresh context | every child                | Black-box validation: the diff, the spec, the oracle and run records, never the implementer's conclusions                                                          |

Measure as the session goes: each Attempt log entry names who did the work; compare attempts, first-pass validations
and flipped checks between the main-loop chain and the delegated children, and move a kind of work only when the
numbers say so, one kind at a time.

## Done when

- [x] Every child done
- [x] The final-tree suites and the local-CDN match pass (oracle, as read in the Attempt log: the released sim; released assets are T-402)
- [x] Every page of the engine series has its `## Covers` section (every page whose code T-360 built; the rule and design pages and picking have no code, Covers audit below)

## Notes / evidence

- Write paths per child are disjoint; T-368, T-369 and T-370 all touch `apps/game/src/renderer/` and run in sequence.
- Children that move files keep tests beside their modules and move nothing outside their stated paths.

- **Covers audit (orchestrator, 2026-11-17):** engine pages with Covers: animation, asset-bundles, asset-loading,
  engine-and-scene, file-layout, render-kit, scene-management, state; release: versions. Gaining theirs in a filed
  child: audio (T-387), camera-rigs (T-385), effects (T-386), pools (T-384), scene-levers (T-391), shader-warm-up
  (T-371). No code to cover in T-360: principles, elm-architecture, patterns, koota and the index (rule pages), and
  picking (no task builds pointer hit tests). The DONE line "every engine spec page has Covers" is read as every page
  whose code T-360 builds; the owner may say otherwise.

- **Follow-up (orchestrator, 2026-11-17):** a `--fail-fast` flag for the browser harnesses (`e2e/versions.ts`,
  `e2e/run.ts`): a mutation run needs only the first FAIL, and mutants that break the page now wait out the 600 s
  timeout (T-366 attempt 5). Add after T-366 commits (the harness is in its oracle snapshot).

- **Closing T-360 (owner, 2026-11-18: "close 360 when it is done, you decide what is done"):** it closes when T-379 to
  T-393 are done and the closing suites (test:e2e, Classic, MVP, levers) pass on one key, with its own allocation
  sites gone (P1, P3, P4, P6, P7) and none added, and every engine spec page whose code it built has `## Covers`.
  Outside it, as their own tasks: T-371, T-394, T-398 and T-400 (the app-wide zero-allocation work, merged by the
  owner into one optimization task). The owner's URL rule (only the page reads the URL) landed with T-379.

## Questions

## Attempt log

### Closing boundary: 2026-11-19, orchestrator (main loop), session 9

Clean worktrees `work/wt/cl-a` and `cl-b` at `195b13d` (the T-374 leak fix), one key `195b13d-621d61a1fa6992ea`, real
GPU (`ADAPTER [real] nvidia/ampere`), records under each worktree's `work/runs/195b13d-621d61a1fa6992ea/`:
`pnpm test --concurrency=1` exit 0 (58/58 turbo tasks; at full concurrency two snapshot tests that run `cargo run`
timed out at Bun's 5 s on the build-directory lock, fixed in `4a491f9`), Classic 10/10, MVP 7/7, levers PASS, presets
PASS, waiting camera PASS, `--mode restart --strict` 1/1 PASS, its planted control FAIL as expected,
`--mode restart --reload --strict` 1/1 PASS, `--mode preview` PASS, test:e2e 232 ok with FAIL only on the two
`[dev] allocation` checks (T-400's, owner's closing note), `e2e/versions.ts --only sim` 3/3 PASS (the match plays the
released sim `2026-11-18-15.31.43` from the release server to tick 60).

Oracle reading (owner, 2026-11-18: "close 360 when it is done, you decide what is done"): the closing note above
governs. The zero-allocation clause went to T-400 by the owner. The local-CDN clause is met for the sim; the match's
assets still come from `/__dev/` (Q17), which no child built, so released assets are filed as T-402 and recorded in
`research/open-questions.md` for the owner to confirm. The validator keys the session-8 children already passed
(V2 to V6); this entry is the parent's suite oracle.
