# T-361: Engine core: store, disposer, event bus, frame loop

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `bun test apps/game/src/engine/` PASS; `pnpm --filter @botzin/game lint` PASS with the new zones, and a planted violation (a pure `state.ts` importing `three`, a `render-kit/` file importing `scenes/`) is reported by lint (negative control, then removed); the allocation gate (T-214 harness) unchanged
- **Attempts:** 2/3
- **Depends on:** none
- **Parent:** T-360

## Objective

The page-level building blocks every scene uses exist in `apps/game/src/engine/`, with the purity and import zones enforced by lint.

## Done when

- [x] `createStore` (reference-preserving dispatch, stable-snapshot notify, `freezeInDev` on the action path only, inert after dispose) with tests
- [x] `createDisposer` (LIFO, idempotent, run-now after dispose, early removal) with tests
- [x] The typed per-scene event bus (closed union, stable snapshot delivery, dispose removes listeners) with tests
- [x] The frame loop calling exactly one active `frame(info)` with a reused `FrameInfo`; frame metrics measured only when subscribed
- [x] ESLint zones in `apps/game/eslint.config.mjs`: pure file names, import zones between `engine/`, `render-kit/`, `scenes/`, `shell/`
- [x] `foldActions` test helper
- [x] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`state.md`](../../specs/game/engine/state.md), [`engine-and-scene.md`](../../specs/game/engine/engine-and-scene.md), [`file-layout.md`](../../specs/game/engine/file-layout.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `apps/game/src/engine/{store,disposer,event-bus,loop}.ts` and their tests, `apps/game/eslint.config.mjs`.
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log

### Attempt 1 (2026-11-17, main loop: orchestrator, Opus 5.5)

- Built `apps/game/src/engine/{store,disposer,event-bus,loop}.ts` with colocated tests; `foldActions` lives in
  `store.ts`. Zones in `apps/game/eslint.config.mjs`: purity (`@typescript-eslint/no-restricted-imports` value imports
  only from pure-named relatives, `no-restricted-globals`, `no-restricted-properties`), `import/no-restricted-paths`
  (engine, render-kit, scenes, shell; one zone per scene folder read from disk), `import/no-cycle`.
- `bun test apps/game/src/engine/`: 26 pass, 0 fail. `pnpm --filter @botzin/game lint`: 420 files, no problems
  (`work/t-360/t-361-game-lint.log`); typecheck exit 0 (`work/t-360/t-361-typecheck.log`).
- Negative control (`work/t-360/t-361-negative-control.log`): a planted `engine/planted/state.ts` importing
  `three/webgpu` and reading `Date.now`/`Math.random` gives `no-restricted-imports`, `no-restricted-globals` and two
  `no-restricted-properties`; `render-kit/planted.ts` importing `scenes/` and `scenes/other/` importing
  `scenes/planted/` give `import/no-restricted-paths`. Positive control in the same run: a pure `reducer.ts` importing
  a value from `./actions.ts` passes. Planted files removed; lint clean after.
- Allocation gate: no app, e2e or page module imports `engine/` yet (grep), so the served bundle does not change; the
  allocation run happens with the batch suites.
- Specs where code wins (with reasons, in the specs): `state.md` (store `options.freeze`; a selector's numeric helper
  lives in a pure-named file, since lint cannot tell it from an impure module), `file-layout.md` (the plugin is
  `import`, not `import-x`; glob zones are separate). `## Covers` added to state, engine-and-scene, scene-management,
  file-layout; index status updated. `doc-links check` PASS.

### Validation (2026-11-17, Opus re-architect) - FAIL

- **Citations.** `target/debug/doc-links check` (binary from the unchanged `tooling/doc-links`; `pnpm --filter
@botzin/doc-links start check` cannot run right now because a concurrent `tooling/asset-pack/Cargo.toml` edit breaks
  `--locked`): `PASS doc-links check: 3097 citations in 681 files, 20 Covers entries, 0 broken`. `refs` on the four
  engine files and `eslint.config.mjs`: every item cites `state.md`, `engine-and-scene.md`, `scene-management.md` or
  `file-layout.md`, each listed in that spec's `## Covers`; tests cite the same headings.
- **Oracle.** `bun test src/engine/` (apps/game): 26 pass, 0 fail. `pnpm --filter @botzin/game lint`: `No problems in
421 files` (later turbo runs fail only on another agent's in-progress `src/engine/scenes/`, outside this task).
  Negative control redone under scratch names (`engine/zzv361/state.ts` importing `three/webgpu` and reading
  `Date.now`, `Math.random`, `performance.now`; `engine/zzv361/kit.ts` and `render-kit/zzv361.ts` importing
  `scenes/zzv361/`; `scenes/zzv361other/x.ts` importing `scenes/zzv361/`): run from `apps/game`, every one is reported;
  positive control `engine/zzv361b/reducer.ts` (type import from three, value import from `./actions.ts`) is clean.
  Scratch files and the `src/render-kit/`, `src/scenes/` folders I created are deleted.
- **Gap.** The same planted files linted **from the repository root** (the pre-commit path: `lint-staged.config.mjs`
  runs `bun lint` once from the root with the nearest config; also `eslint --flag unstable_config_lookup_from_file`)
  report the purity rules but **no `import/no-restricted-paths` error at all**. The rule's `basePath` defaults to
  `process.cwd()`, so `./src/engine`, `./src/render-kit`, `./src/scenes/<name>` resolve under the repo root and every
  zone is silently inert. Fix: `basePath: import.meta.dirname` in the rule options, then redo the negative control from
  both `apps/game` and the root.
- **Frames.** None (no rendering in scope).
- **Diff.** Nothing allocated per frame: `deliver` with no metrics subscriber, `emit` and `dispatch` with an unchanged
  state reuse snapshots rebuilt only after a subscription change; one reused `FrameInfo`. Only class is `DisposeError
extends AggregateError`; named exports; `node:path` `join` in the config. Note (not a gap): `createDisposer` never
  compacts its slot array while one entry stays live, so a long-lived scope with repeated add/remove grows by one
  `undefined` slot per `add`; worth a test or a compaction when the engine scope uses early removal.
- **Questions settled.** (1) Allocation gate: acceptable without a run. `rg` finds no importer of `engine/` in apps,
  packages, tooling or e2e and no `import.meta.glob` in `apps/game/src`, so the served module graph is unchanged and the
  T-214 harness would measure the same code; the first task that imports `engine/` from a page owns the run. (2) Spec
  amendments are reasonable under principles.md section 6.3: the selector-helper rule is a stated, stricter rule the
  lint can enforce, and `import` is what `packages/eslint-config/base.mjs` loads (lines 113 to 119). Tidy-up: the
  `selectors.ts` row of the purity table still says "plain numeric helpers"; edit the row instead of "code wins over
  the table above".
- **Verdict.** FAIL: the import zones are cwd-dependent and inert at commit time; close it with `basePath` and a
  root-cwd negative control. Everything else passes.

### Attempt 2 (2026-11-17, main loop: orchestrator, Opus 5.5)

- Validator gap fixed: `import/no-restricted-paths` now takes `basePath: import.meta.dirname`, so the zones resolve
  against `apps/game` whichever directory lint runs from (lint-staged runs from the root).
- Negative control redone from the root with lint-staged's form (pinned `node_modules/.bin/bun lint --no-script
--no-warn-ignored`, `work/t-360/lint-from-root.sh`) and from `apps/game`: both report the purity rules on a planted
  `engine/zz-planted/state.ts` and `import/no-restricted-paths` on `render-kit/` -> `scenes/` and scene -> scene
  (`work/t-360/t-361-negative-control-2.log`). Planted files removed.
- `state.md`: the `selectors.ts` row of the purity table now says helpers come only from pure-named files (validator
  tidy-up).

### Validation 2 (2026-11-17, Opus re-architect) - PASS

- **Citations.** `target/debug/doc-links check` (pnpm route still blocked by T-363's `Cargo.toml` edit and `--locked`):
  `PASS doc-links check: 3119 citations in 687 files, 20 Covers entries, 0 broken`.
- **Oracle.** `bun test` on the four engine test files: 26 pass, 0 fail. Pinned `bun lint --no-script --max-warnings 0`
  on `eslint.config.mjs` and the eight engine files: `No problems in 9 files`. The full `@botzin/game` lint currently
  fails only in T-362's in-progress `src/engine/scenes/` and `src/scenes/{params,registry}.ts`, outside this task.
- **Negative control, redone.** Scratch `engine/zzv361/state.ts` (value import of `three/webgpu`, `Date.now`,
  `Math.random`, `performance.now`), `engine/zzv361/kit.ts` (engine to scenes), `render-kit/zzv361.ts` (render-kit to
  scenes), `scenes/zzv361other/x.ts` (scene to scene), positive control `engine/zzv361b/reducer.ts`. From the repo root
  in lint-staged's form (`node_modules/.bin/bun lint --no-script --no-warn-ignored <repo-relative files>`): the six
  purity errors and all three `import/no-restricted-paths` errors, positive control clean. From `apps/game`: the same
  nine errors. Scratch files deleted; T-362's `scenes/params.ts` and `scenes/registry.ts` untouched.
- **Frames.** None (no rendering in scope).
- **Diff.** `basePath: import.meta.dirname` closes the Validation 1 gap; the `selectors.ts` row of `state.md` now
  matches the prose (helpers only from pure-named files). No new findings; the disposer slot-growth note stands as a
  note.
- **Verdict.** PASS.
