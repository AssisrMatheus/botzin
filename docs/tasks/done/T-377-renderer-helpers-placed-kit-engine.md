# T-377: Renderer helpers placed in the kit and the engine; kit names

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `tsc`, ESLint (import zones) clean; `bun test apps/game/src/render-kit apps/game/src/engine` PASS with the same counts; `bun run e2e/run.ts --only dev:kit` and `--only dev:materials` PASS; doc-links PASS; `render-kit/` has no import from `renderer/` left except the files named "stays" (grep in the report).
- **Attempts:** 2/3
- **Depends on:** T-376.
- **Parent:** T-370

## Objective

the 19 `renderer/` helpers the kit imports (T-368 Validation 1) and the engine-level renderer pieces sit in their folders; `loadMatchStatics`, `loadMatchInteriors`, `createMatchPipeline` get kit names.

## Done when

- [x] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [x] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [x] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [x] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370b"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Goal:** the 19 `renderer/` helpers the kit imports (T-368 Validation 1) and the engine-level renderer pieces sit in
  their folders; `loadMatchStatics`, `loadMatchInteriors`, `createMatchPipeline` get kit names.
- **Moves** (proposal, Q9): `renderer/webgpu.ts`, `webgpu-error.ts` → `engine/webgpu.ts`, `engine/webgpu-error.ts`;
  `renderer/{world-environment,environment,map-environment,static-detail,interior-ambient,interior-materials,interior-fog,terrain-detail,dts-diffuse,node-materials,shape-light,torque-nodes,scalar-uniform}.ts`
  → `render-kit/stack/` or `render-kit/world/` by subject; `renderer/ktx-textures.ts` → `render-kit/shapes/` (loader
  factory used by the engine: Q12); `effects/additive-pass.ts` → `render-kit/stack/features/`;
  `renderer/dev-inspector.ts`, `uniform-groups.ts`, `frame-diff.ts` → `debug/`. Renames:
  `loadMatchStatics` → `loadStatics`, `loadMatchInteriors` → `loadInteriors`, `createMatchPipeline` → `createPipeline`
  (or the names the T-368 validator asked for).
- **Stays:** `renderer/match-scene-objects.ts`, `match-replicas.ts`, `map-scenery.ts` (match content: T-389);
  everything `match-engine.ts` alone uses.
- **Depends on:** T-376.
- **Oracle:** `tsc`, ESLint (import zones) clean; `bun test apps/game/src/render-kit apps/game/src/engine` PASS with the
  same counts; `bun run e2e/run.ts --only dev:kit` and `--only dev:materials` PASS; doc-links PASS; `render-kit/` has no
  import from `renderer/` left except the files named "stays" (grep in the report).
- **Allocation sites:** none.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

**Batch boundary B1: after this child, `test:e2e` and Classic on one key (moves only; MVP and levers optional).**

## Questions

## Attempt log

### Attempt 1: 2026-11-18, main loop

- **Moves** (`work/t-360/t368-move.py helpers` and `helpers2`: 37 files, plain renames, imports rewritten in 78 + 7
  files; Q9 placements, now rows of file-layout.md's moves table):
  - `renderer/{webgpu,webgpu-error}.ts` → `engine/`.
  - `renderer/{shape-light,dts-diffuse,terrain-detail,interior-ambient,scalar-uniform}.ts` → `render-kit/stack/` (the
    terms `scene-lighting.ts` builds with, and the uniform helper); `effects/additive-pass.ts` →
    `render-kit/stack/features/`.
  - `renderer/{node-materials,static-detail,ktx-textures}.ts` → `render-kit/shapes/`; `renderer/torque-nodes.ts` →
    `render-kit/animation/`.
  - `renderer/{world-environment,environment,map-environment,interior-materials,interior-fog}.ts` →
    `render-kit/world/`, and `world-foliage.ts` with its two tests (not in the plan's list: `map-environment.ts` imports
    its constants, so leaving it would keep a kit → `renderer/` import in non-test code).
  - `renderer/{dev-inspector,uniform-groups,frame-diff}.ts` → `debug/`.
- **Renames:** `loadMatchStatics` → `loadStatics`, `loadMatchInteriors` → `loadInteriors`, `createMatchPipeline` →
  `createPipeline`, and the type `MatchPipeline` → `Pipeline`.
- **One non-move change:** `DEFAULT_MAP_ID` moved from `map-environment.ts` to `scenes/params.ts`. The shell
  (`shell/map-param.ts`) reads it, and the shell may not import the render kit (import zone); it reaches scenes only
  through `params.ts` and the registry. `match-engine.ts` imports it from there. T-378 owns the match's `map` param.
- **Test changed (named):** `debug/dev-inspector.test.ts` "only match-engine.ts imports it": the expected dynamic
  import is `'../debug/dev-inspector.ts'`, and the static-import ban matches any path ending in `dev-inspector.ts` (it
  matched only `./dev-inspector.ts`). The rule is unchanged.
- **Kit → `renderer/` imports left** (the oracle's "stays" list, extended; recorded in render-kit.md "Where it lives"):
  `world/environment.ts` → `water.ts`, `water-depth.ts`, `water-liquid.ts`, `water-mask.ts` (T-389 places the water)
  and `dev-assets.ts`; `world/static-view.ts` → `dev-assets.ts` (the `/__dev/` fetch, until the match reads through
  the asset scope: T-389, T-392); tests only: `bot-animator.ts` (T-383), `match-scene-objects.ts`, `world-effects.ts`,
  `foliage-wasm.ts` (T-389), `nameplate-rules.ts` (T-388). `engine/` imports nothing from `renderer/`.
- **Docs:** `work/t-360/t377-stale-paths.py` rewrote the old paths and the three names in 18 living docs and two preset
  JSON citations (`packages/graphics-presets/presets/{classic,modern}.json` `render.msaaSamples`), plus one Rust doc
  line (`tooling/asset-pack/src/encode_ktx2.rs`); Covers of render-kit.md, animation.md (`torque-nodes.ts`) and
  engine-and-scene.md (`engine/webgpu*.ts`); file-layout.md's tree and moves table. D4: `e2e/allocation-sites.ts`'s one
  path string (`additive-pass.ts`) and `e2e/classic.ts`'s row 6 test path follow the move.
- **Checks:** `tsc` clean in a scope-only worktree holding only this task's paths (`work/wt/t377`; the main tree has
  T-395's and T-367's edits in progress); ESLint clean on the 107 moved and rewritten files (import zones and
  `import/no-cycle` included); kit, engine and moved tests 385 before
  (`work/runs/cd3d0db-f5e2fac721c345bd/t377-before.result`), 385 after
  (`work/runs/cd3d0db-c972068dfc7eecd5/t377-after.result`); doc-links PASS (49 Covers).
- **Browser and whole-app checks** (worktree `work/wt/t377`, real GPU `nvidia/ampere`; records copied to
  `work/t377/runs-attempt1/`): `e2e/run.ts --only dev:kit` PASS (100.000% within 13, 921600 of 921600 equal);
  `--only dev:materials` PASS (34 statics, 382 materials, no non-node material); `bun test src e2e` 1419 pass, 3 skip,
  1 fail: `renderer/loaded-world.test.ts` cannot find `agent-browser` on the PATH of a plain `bun test` (it drives a
  browser; the same failure without this change, T-397 Attempt 1 point 1), not a result of the move.

### Validation 1: 2026-11-18, re-architect (black box) - FAIL

- **Scope.** Worktree `work/wt/t377` checked against the main tree first: every listed path identical (`diff -rq`,
  only `.eslintcache`/`.turbo` differ); checks run there, docs and doc-links in the main tree. Scratch:
  `work/t377/validate1/`.
- **Citations.** `pnpm --filter @botzin/doc-links start check` in the main tree: `FAIL doc-links check: 3471 citations
in 755 files, 54 Covers entries, 6 broken`; all 6 are in other workers' untracked files
  (`scenes/match/{plan-assets,state}*.ts` -> `docs/specs/game/scenes/match.md#assets|#state`), none in this task's
  paths. Moved files carry their old citations unchanged; Covers: render-kit.md (folders), animation.md
  (`render-kit/animation/`), engine-and-scene.md (`engine/webgpu*.ts`); `debug/` files had no spec at HEAD either.
- **Oracle.** `tsc --noEmit` exit 0 and `bun lint --max-warnings 0 src e2e` "No problems in 469 files" (import zones,
  `import/no-cycle`) in the worktree (`tsc.log`, `eslint.log`). The attempt's e2e records (key `cd3d0db-fd21bcd2…`) no
  longer matched the worktree key (`cd3d0db-5abd66ec0c2214fe`, no source newer than the runs), so re-run through
  run-record, real GPU `nvidia/ampere`: `t377-v1-dev-kit` PASS (100.000% within 13, 921600 of 921600 equal),
  `t377-v1-dev-materials` PASS (34 statics, 382 materials, non-node []); copied to
  `work/t377/validate1/cd3d0db-5abd66ec0c2214fe/`. Counts: the `t377-after` record (385, 51 files) predates the
  `helpers2` step; re-run on the final tree, same command: 388 tests in 53 files = 385 + the 3 world-foliage tests
  (2 pass, 1 skips only because `work/t-285` is not linked in the worktree; its ROOT depth `../../../../..` resolves to
  the repo root). The 3 skips (`thread-pose`, `dev-inspector` dist, `world-foliage-world3`) are worktree inputs.
- **Frames.** None compared beyond dev:kit's own readback (exact).
- **Diff.** (1) Moved files vs HEAD (`movediff.py`, 37 files): only import specifiers, import order/grouping, the
  `../../../..` ROOT depth in 6 tests, `MatchPipeline` -> `Pipeline`, and `DEFAULT_MAP_ID` removed from
  `map-environment.ts`. Nothing else. (2) `debug/dev-inspector.test.ts`: `sources()` still walks `src/`; the dynamic
  import string follows the path and the static-import ban widens to any path; same rule, stricter. No mutation list
  needed. (5) No stale old path or old name in code, e2e, packages, tooling or living docs; left only in mail, ADR
  0018/0019/0022 (records) and file-layout.md's moves-table source column.
- **Verdict.** FAIL, two doc gaps (no code change needed):
  1. `docs/specs/game/engine/file-layout.md:103` (shell row of "What each top-level folder may import") still says the
     shell never imports "any other `scenes/` file" besides the registry; `shell/map-param.ts:5` now imports
     `scenes/params.ts` (first such import; ESLint already allows it). Add `scenes/params.ts` to the shell's "May
     import", and let file-layout.md:79 / scene-management.md Covers (line 201) say params.ts also holds the constants
     the shell needs (`DEFAULT_MAP_ID`). The placement itself is right: it is the only `scenes/` file the shell may
     reach, and the match's `map` param is T-378's.
  2. render-kit.md "Where it lives" assigns kit -> `renderer/` imports to later children whose task files do not name
     them: `renderer/water.ts` (T-389 places `water-*`, which does not match `water.ts`) and `renderer/dev-assets.ts`
     (neither T-389 nor T-392 names it). Name both in the owning child's Places list (or move them now); the other left
     imports are owned (`bot-animator` T-383, `nameplate-rules` T-388, `match-scene-objects`, `world-effects`,
     `foliage-wasm`, `water-depth|liquid|mask` T-389).

### Attempt 2: 2026-11-18, main loop (Validation 1's two doc gaps; no code change)

- **Gap 1 fixed:** file-layout.md's import table lets the shell import `scenes/params.ts` (types and the constants it
  needs to build a scene's params); the tree line and scene-management.md's Covers say `params.ts` holds
  `DEFAULT_MAP_ID`.
- **Gap 2 fixed:** T-389's Places list names `renderer/water.ts` beside `water-*`; T-392 gains a Places item for
  `renderer/dev-assets.ts`; render-kit.md's table names T-392 for it.
- Test count on the final tree (validator): 388 = 385 + the three `world-foliage` tests moved by `helpers2`.
- doc-links PASS (the six broken citations the validator saw were T-378's new files citing match.md sections not yet
  written; match.md now has "State" and "Assets").

### Validation 2 (closing): 2026-11-18, re-architect (black box) - PASS

- **Code unchanged since Validation 1.** `find` over `render-kit/`, `engine/webgpu.ts`, `debug/`, `shell/`,
  `scenes/params.ts` and `renderer/` for files newer than `work/t377/validate1/doc-links.log`: none. Validation 1's
  code and run checks stand; no rerun.
- **Gap 1 closed.** file-layout.md:104 shell row "May import" names `scenes/params.ts` (types and the constants the
  shell needs); tree lines 79-80 name `DEFAULT_MAP_ID`; scene-management.md:201 Covers says the same. Matches
  `shell/map-param.ts:5` importing `DEFAULT_MAP_ID` from `scenes/params.ts:12`.
- **Gap 2 closed.** T-389 Places (lines 29-31) lists `water` beside `water-*` and names `water.ts`; T-392 gains a
  Places item for `renderer/dev-assets.ts` (imported by `render-kit/world/environment.ts:20` and `static-view.ts:16`);
  render-kit.md:135-136 assigns them to T-389 and T-392.
- **Links.** `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3471 citations in 755 files, 54
Covers entries, 0 broken`.
- **Verdict.** PASS.
