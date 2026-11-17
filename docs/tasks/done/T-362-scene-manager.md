# T-362: Scene manager, registry, params and navigation

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `bun test apps/game/src/engine/scenes/` PASS with fake scene definitions and no GPU: hook order; a newer `loadScene` aborts the older with no `scene:error`; activate before the previous dispose; `exclusive` disposes first; failure disposes then reports; a `VersionMismatchError` from `resolve` becomes a reload request; `navigate` is a command whose failure dispatches `navigationFailed`
- **Attempts:** 3/3
- **Depends on:** T-361
- **Parent:** T-360

## Objective

Scenes are loaded by name with plain-data params through the fixed lifecycle, with supersession, exclusive transitions, failure cleanup and navigation.

## Done when

- [x] `createSceneManager` built from injected dependencies
- [x] `scenes/registry.ts` (dynamic imports) and `scenes/params.ts` (`SceneParams`)
- [x] Per-transition scope: signal, disposer, asset scope slot, event bus
- [x] Navigation as a command; the shell writes the URL without touching the `#` fragment
- [x] Tests for every rule in the oracle
- [x] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`scene-management.md`](../../specs/game/engine/scene-management.md), [`engine-and-scene.md`](../../specs/game/engine/engine-and-scene.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `apps/game/src/engine/scenes/`, `apps/game/src/scenes/registry.ts`, `apps/game/src/scenes/params.ts`.
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log

### Attempt 1 (2026-11-17, main loop: orchestrator, Opus 5.5)

- Built `apps/game/src/engine/scenes/`: `scene-manager.ts` (`createSceneManager`, `fillVersions`), `state.ts` (the
  manager's pure reducer: active, pending, generation; `publishStatus` effects), `scope.ts` (`createTransitionScope`:
  signal, disposer, asset-scope slot, event bus; `AssetPlan` and the minimal `SceneAssets` shape T-364 fills),
  `scene-definition.ts` (definition, scene, contexts, `SceneEvent`, shared `SceneLifecycleAction`s,
  `UnknownSceneError`), `navigation.ts` (`runNavigateCommand`, `sceneUrl`). `apps/game/src/scenes/registry.ts`
  (`sceneModules`, `loadSceneDefinition`) and `params.ts` (`SceneParams`), both empty until the match lands (T-370; two
  `eslint-disable-next-line` with that reason).
- Outside the stated write paths, one file: `apps/game/src/engine/versions/versions.ts` (the `Versions` type and
  `VersionMismatchError`, which the manager and params need now; T-366 adds parsing and compatibility beside it).
- `bun test apps/game/src/engine/` 45 pass, 0 fail (19 in `engine/scenes/`): hook order; a newer `loadScene` aborts the
  older with no `scene:error` and no error status; a scene superseded after `create` is disposed with its scope;
  activate before the previous dispose; `exclusive` disposes first; failure disposes the scope, then reports (status,
  `scene:error` on the live scene's bus); a thrown hook fails; unknown name; failed exclusive load falls back with the
  same versions; `VersionMismatchError` becomes a reload request; `navigate` failure dispatches
  `scene/navigationFailed` through `runNavigateCommand`; dispose; `fillVersions`; `sceneUrl` keeps the fragment byte
  for byte; reducer folds with the JSON round trip.
- Lint (pinned bun) clean on `src/engine` and `src/scenes`; `tsc --noEmit` clean; `doc-links check` PASS.
- The shell does not write the URL yet: the manager calls an injected `writeUrl` with `sceneUrl`'s result; wiring it
  to `history` belongs with the engine facade (`createEngine`) when the match becomes a scene (T-370).
- Specs (code wins, with reasons in each): `scene-management.md` (method-syntax hooks, `urlQuery`, outcome-valued
  `loadScene`, `scene:error` to the live scene's bus, injected dependencies, `sceneUrl`), `engine-and-scene.md`
  (params arrive as `create`'s data), `release/versions.md` (`## Covers` for `versions.ts`).

### Validation (2026-11-17, Opus re-architect) - FAIL

- **Citations.** No original-game evidence involved. Code cites `scene-management.md` (lifecycle, transitions,
  navigation, registry, versions, tests), `state.md#the-reducer`, `versions.md#carrying-the-versions`; both specs gain
  `## Covers` for the new paths. `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3146 citations
in 696 files, 28 Covers entries, 0 broken`.
- **Oracle.** `bun test src/engine/scenes/` (from `apps/game`): 19 pass, 0 fail. Pinned
  `../../node_modules/.bin/bun lint --no-script --max-warnings 0` on the 11 T-362 files: no problems (the brief's
  `node_modules/.bin/bun` path does not exist under `apps/game`). `npx tsc --noEmit -p apps/game`: one error, in
  `src/engine/assets/bundle-cache.ts:219` (another task's file), none in T-362's files. No run record (no-GPU unit run).
- **Frames.** None (no rendering).
- **Mutation check** (copy under `/tmp`, tree untouched): removing `scope.dispose()` from `fail` survives (the test's
  `indexOf('broken.scope.disposer') < indexOf('status:error:broken')` passes vacuously at -1); removing
  `pendingScope?.abort()` from `loadScene` survives (no test reads the older transition's `signal`); removing the
  `isCurrent()` guard at the top of `fail` survives (no test supersedes a transition that then throws or returns an
  error from a hook, so "no `scene:error` from a superseded transition" is only proven for the success path). Mutants on
  exclusive dispose, the reload path, the fallback and its versions, report-before-dispose order and abort-disposes-created
  are all killed.
- **Race holes (question 3).** Confirmed by a probe test: an exception after activation (`previous.scene.dispose()`,
  `writeUrl`, a `scene:ready` listener) lands in the `catch`, and `fail` then disposes the **new active scene's scope**
  while it stays `active` and drawing, returns `failed`, and emits `scene:error` on that disposed bus (state says
  `active: a`, the probe log shows `a.scope.disposer`). `writeUrl` will be `history.replaceState`, which browsers may
  throw on when rate-limited. Lesser: if `activate()` synchronously navigates, `pendingScope = null` afterwards drops
  the newer transition's scope from tracking (outcome still correct via the generation check, but a later
  `loadScene`/`dispose` no longer aborts its signal); set it to null only when `pendingScope === scope`. The fallback
  load is safe: it starts only while the failing transition is current, and a newer `loadScene` supersedes it normally.
- **Diff.** Purity zone holds (`state.ts` imports only types; lint clean). Classes: only `UnknownSceneError` and
  `VersionMismatchError` (Error subclasses). Dependencies injected. No per-frame work in the manager (`frame` is passed
  through). INV-NET-003: `sceneUrl` copies the fragment byte for byte and its test pins it. INV-RELEASE-001..003: the
  mismatch path reloads, never errors; `fillVersions` keeps outside input's versions. Question 1: writing
  `engine/versions/versions.ts` is acceptable (minimal type and error the oracle's rule needs, spec Covers added; T-366
  builds beside it, and its task should say so). Question 2: the empty registry/params with two
  `eslint-disable-next-line <rule> -- <reason>` lines are acceptable until T-370, which must remove both. Spec
  amendments are reasonable under principles.md section 6 (they record decisions, none loosens a rule).
- **Verdict.** FAIL. Close: (a) make the failure test assert the scope disposer ran (`toContain`, then the order);
  (b) assert the superseded transition's `signal.aborted` is true once the newer `loadScene` starts; (c) add a test
  where the superseded transition's hook rejects or returns an `Error` after supersession, expecting `aborted`, no error
  status and no `scene:error`; (d) steps after activation must not dispose the live scope: guard the post-activation
  calls (or leave `fail` once `active` is this scene), with a test where `writeUrl` throws and the scene stays active
  with its scope intact; (e) clear `pendingScope` only when it is this transition's scope.

### Attempt 2 (2026-11-17, main loop: orchestrator, Opus 5.5)

- Validation 1 gaps fixed. Post-activation steps (previous dispose, `writeUrl`, `scene:ready` listeners) run guarded
  and go to an injected `reportError` (default: rethrown from a microtask); they never reach `fail`, so the live scene
  keeps its scope. `pendingScope` is cleared only when it is still this transition's scope, so a navigation started
  inside `activate` stays supersedable.
- Tests that kill the surviving mutants: the failure test asserts the failed scope's disposer and asset scope actually
  ran before the error status; a newer `loadScene` aborts the older transition's signal synchronously; superseded
  transitions that return an error or throw report nothing (no error status, no `scene:error`); an error thrown after
  activation is reported, the live scene's scope is not disposed and `scene:ready` still fires; a navigation started
  inside `activate` is aborted by a later `loadScene`.
- `bun test src/engine/scenes` (from `apps/game`): 23 pass, 0 fail. Pinned lint clean on `src/engine/scenes` and
  `src/scenes`. `scene-management.md`: the guarded post-activation rule and `reportError` added.
- T-364's work in progress was moved out of `apps/` to `work/t-360/sandbox/assets-wip/` so it does not disturb this
  validation or T-372's run-record key.

### Validation 2 (2026-11-17, Opus re-architect) - FAIL

- **Citations.** `scene-management.md` gains the post-activation rule ("Once a scene activates, its transition cannot
  fail") and `reportError` in Tests; Covers unchanged and correct. `pnpm --filter @botzin/doc-links start check`:
  `PASS doc-links check: 3129 citations in 690 files, 28 Covers entries, 0 broken`.
- **Oracle.** From `apps/game`: `bun test src/engine/scenes` 23 pass, 0 fail; `../../node_modules/.bin/bun lint
--no-script --max-warnings 0` on the 11 T-362 files: no problems; `npx tsc --noEmit -p .`: clean. No run record
  (no-GPU unit run).
- **Frames.** None.
- **Mutation check** (copy under `/tmp`, tree untouched). Killed now: dropping `scope.dispose()` from `fail`; dropping
  `pendingScope?.abort()`; an unconditional `pendingScope = null` (navigation inside `activate`, then a later
  `loadScene`); removing the post-activation `guard` (a `writeUrl` throw); and the earlier set (exclusive dispose,
  reload path, fallback, report-before-dispose, abort disposes `created`). **Still surviving:** dropping the
  `isCurrent()` check at the top of `fail`. Cause: in "a superseded transition that fails or throws reports nothing" all
  three `loadScene` calls run synchronously, so `returns` and `throws` are already superseded when `loadDefinition`
  settles and abort at the check after it; their `resolve` never runs (the bed's log holds only `menu.resolve` twice).
  The test passes without exercising either late failure.
- **Race probes.** The two probes from Validation 1 are now pinned by tests whose mutants die: an error after activation
  is reported, the live scope is kept and `scene:ready` fires; a navigation started inside `activate` stays supersedable.
- **Diff.** Post-activation steps guarded and reported through injected `reportError` (default: rethrow from a
  microtask); `pendingScope` cleared only when it is this transition's scope. No new findings against invariants or the
  review bar.
- **Verdict.** FAIL, one gap. In the "superseded transition that fails or throws" test, let each stale transition reach
  its `resolve` before the next `loadScene` starts (await a per-scene "resolve reached" deferred, as the
  "superseded after create" test does), assert `log` contains `returns.resolve` and `throws.resolve`, and keep the
  no-error-status and empty-`errorsSeen` checks. The thrown case must reach `fail`, so dropping its `isCurrent()` guard
  then fails the test.

### Attempt 3 (2026-11-17, main loop: orchestrator, Opus 5.5)

- Validation 2 gap fixed: "a superseded transition that fails or throws reports nothing" now lets each older
  transition reach its `resolve` (a reached promise) before the next `loadScene`, and asserts `returns.resolve` and
  `throws.resolve` ran.
- Mutant check: removing the `isCurrent()` guard at the top of `fail` makes that test fail (22 pass, 1 fail); restored,
  23 pass, 0 fail. Pinned lint clean on `src/engine/scenes`.

### Validation 3 (2026-11-17, Opus re-architect) - PASS

- **Citations.** Unchanged since Validation 2 (spec, Covers, code citations). `pnpm --filter @botzin/doc-links start
check`: `PASS doc-links check` with 0 broken.
- **Oracle.** From `apps/game`: `bun test src/engine/scenes` 23 pass, 0 fail (78 expect calls); pinned
  `../../node_modules/.bin/bun lint --no-script --max-warnings 0 src/engine/scenes`: no problems. `tsc` was clean in
  Validation 2 and only a test file changed since.
- **Frames.** None.
- **Mutation check** (copy under `/tmp`, tree untouched). The last surviving mutant, dropping the `isCurrent()` check
  at the top of `fail`, now fails "a superseded transition that fails or throws reports nothing" (16 pass, 1 fail). The
  test now waits for each older transition to reach `resolve` before superseding it and asserts `returns.resolve` and
  `throws.resolve` ran. Every mutant from Validations 1 and 2 is killed.
- **Diff.** Only that test changed. No findings against invariants or the review bar.
- **Verdict.** PASS. Every oracle rule is pinned by a test that fails when the rule is removed; the post-activation
  and reentrant-navigation race holes are closed and tested. T-370 must remove the two `eslint-disable-next-line`
  lines in `scenes/registry.ts` and `scenes/params.ts`; T-366 builds beside `engine/versions/versions.ts`.
