# T-364: Asset runtime and scene asset scope

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `bun test apps/game/src/engine/assets/` PASS with a fake fetch: de-duplication, `high` before `low`, one retry on a transient failure and none after abort, reference counts with dependencies, 5 s grace eviction and its cancellation, a failed load leaves no entry, readiness outcomes for every ending, `acquireOne` released by dispose, double `releaseOne` ignored, nothing leased after dispose; manifests validated before use
- **Attempts:** 2/3
- **Depends on:** T-361, T-363
- **Parent:** T-360

## Objective

The client loads bundles through one engine-level runtime and per-scene scopes with blocking and deferred lanes, leases and readiness values.

## Done when

- [x] `createAssetRuntime` (fetch queue, decode pool, bundle cache)
- [x] `createAssetScope` (`load`, `get`, `whenReady`, `acquireOne`, `releaseOne`, `dispose`)
- [x] Monotonic byte progress of the blocking lane published to the shell bus
- [x] The GPU content cache keyed by integer content id, retained across scenes
- [x] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`asset-loading.md`](../../specs/game/engine/asset-loading.md), [`asset-bundles.md`](../../specs/game/engine/asset-bundles.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `apps/game/src/engine/assets/`.
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log

### Attempt 1 (2026-11-17, main loop: orchestrator, Opus 5.5)

- Built `apps/game/src/engine/assets/`: `fetch-queue.ts` (two lanes, a concurrency bound, de-duplication by URL with
  shared ownership, every caller's signal, one retry for a network error or 5xx and none after an abort, the size
  checked as chunks arrive), `decode-pool.ts` (`hardwareConcurrency - 1`, at least 1), `bundle-cache.ts` (keyed by
  the resolved manifest URL, references, dependencies held by their dependants, 5 s grace eviction with an injected
  scheduler, a failed or abandoned load leaves no entry), `manifest.ts` (index and manifest validation against the
  v1 schemas' shape, `dev` accepted, plus: a manifest names the bundle it was fetched for, roles list only its files),
  `asset-runtime.ts` (wires them; the pinned version's index fetched once and checked), `asset-scope.ts` and its pure
  `scope.state.ts` (lanes, leases in one table, `acquireOne`/`releaseOne`, readiness values, monotonic blocking-lane
  bytes), `readiness.ts`, `gpu-cache.ts` (integer content ids, leases, zero-lease entries kept, budget eviction
  oldest release first, never a leased entry, one over-budget diagnostic).
- Shell bus: `assets/progress` and the `loading` share (only moves forward; 0 on `renderer/loading`, null on
  `renderer/ready`), outside the stated write path (`apps/game/src/shell/game-bus.ts` and its test). The engine facade
  dispatches the scope's `onProgress` into it when it is built (T-370).
- Developed in `work/t-360/sandbox/` while T-372's browser runs needed `apps/` still, then moved back.
- `bun test apps/game/src/engine/` 83 pass, 0 fail (34 in `engine/assets/`: de-duplication; `high` before `low`; one
  retry on 5xx and on a network error, never on a 4xx, none after an abort; shared-request abort; a queued abort
  settles; size checks; reference counts with dependencies; grace eviction and its cancellation; failed load leaves no
  entry; unknown name; abort of the last caller; scope: blocking before deferred, readiness for ready, failed,
  aborted, unplanned; schema-failing manifest fails the lane; `acquireOne` released by dispose, double `releaseOne`
  ignored, nothing leased after dispose; monotonic progress; cache back to baseline after the grace period; index of
  another version fails; GPU cache budget, flush, ids; decode bound). `bun test src/shell` 127 pass.
- Pinned lint clean on `src/engine`, `src/scenes`, `src/shell/game-bus*.ts`; `tsc --noEmit` clean; `doc-links check` PASS.
- Specs: `asset-loading.md` (status, injected parts, shared-ownership de-duplication, scope rules, progress counting,
  GPU cache shape, `## Covers`), `asset-bundles.md` (the client's two extra manifest rules), `engine-and-scene.md`
  and `shell.md` (the bus progress action).

### Validation (2026-11-17, Opus re-architect) - FAIL

- **Citations.** New code cites `asset-loading.md` (`#the-asset-runtime`, `#the-scene-asset-scope`,
  `#readiness-outcomes`, `#required-and-deferred`, `#gpu-content-caches`) and `asset-bundles.md` (`#cdn-layout`,
  `#validation`); `asset-loading.md` gains `## Covers` for `apps/game/src/engine/assets/`; the bus change cites
  `engine-and-scene.md#the-react-boundary`. `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3177
citations in 707 files, 37 Covers entries, 0 broken`. `manifest.ts` read against
  `packages/game-schema/schema/assets-index-v1.schema.json` and `asset-bundle-v1.schema.json`: patterns, required
  keys, `additionalProperties: false`, `minProperties`, `minItems`, `uniqueItems`, the kind and colour enums and
  `integer >= 0` all agree.
- **Oracle.** Re-run on the current tree (no run record): `bun test src/engine/assets` 34 pass, 0 fail;
  `bun test src/shell/game-bus.test.ts` 11 pass; `bun lint --no-script src/engine src/shell/game-bus.ts` no problems in
  33 files; `tsc --noEmit -p .` no errors.
- **Frames.** None (no rendering).
- **Diff.** Purity zone, Error-only classes, injected dependencies and action-path-only all hold. Defects, each
  reproduced in a `/tmp` copy, never in the tree:
  1. **Abort then rejoin (blocking).** An entry whose last caller left is aborted but stays in its map until its
     promise settles, so a caller that never aborted joins it and is rejected with `AbortError`.
     Fetch queue: caller A for `u` aborts, caller B asks for `u` in the same tick (no signal) -> B rejects with
     `AbortError`, 1 fetch call. Bundle cache: the only reference on `maps/a` aborts while `loadFiles` is still
     pending (a running decode ignores its signal: `decode-pool.ts` lets a started task finish), B acquires `maps/a`
     at once -> B rejects with `AbortError`, size 0. This is the scene-swap case the spec names ("a scene swap that
     asks for the same map again") and breaks "one caller aborting rejects only its own promise": the new scope's
     blocking lane returns an abort nobody asked for. Fix: when the controller of a shared fetch entry or cache entry
     is aborted, remove it from `entries` at once (the settling `finally`/`evict` must then only clean up if it is
     still the entry in the map), so the next caller starts a fresh request; add both tests.
  2. **Untested rules (mutations survive, 34/34 pass).** (a) The lease that arrives after dispose is given back
     (`asset-scope.ts`, `runtime.release(name)` in the `disposed` branch): removing it passes; the oracle's "nothing
     leased after dispose" is only tested as an `acquireOne` called after dispose. Add a test where dispose runs
     while the acquisition is in flight but resolves, and check `runtime.references` is 0. (b) A dependency that
     settles after its dependant failed is released (`bundle-cache.ts`, the `else release(dependency)` branch):
     replacing it with a plain push passes. (c) The scope's top-up of a bundle another scope was loading
     (`arrived < ownBytes`): disabling it passes.
  3. **Manifest role check (minor).** `path in files` follows the prototype: `roles: { x: ["constructor"] }` is
     accepted. Use `Object.hasOwn`. Not a schema disagreement (the schema has no such rule), but the client's own
     extra rule is wrong.
  4. Notes, no change required: `assets/progress` with `loading === null` (after `renderer/ready`) sets a share again;
     ignoring it while not loading would be safer. A retried file reports its first attempt's chunks twice (clamped
     by the reducer, so harmless). `acquireOne` on an already planned name replaces that name's `whenReady` outcome.
     `decode-pool.ts` `start` doc comment says "download".
- **Questions.** (1) The bus change is acceptable: the Done-when line requires bus publication, so the stated write
  path was too narrow, and "only moves forward" (largest share kept, 0 on `renderer/loading`, null on
  `renderer/ready`) is what `engine-and-scene.md` already required. (2) A hand-written check is acceptable (no schema
  library in the client, the Rust side validates with the schemas) and it agrees today; drift is the risk, so a test
  that feeds the same valid and invalid documents to the TS check and to the schemas would make agreement an oracle
  rather than a reading (recommended, not required for this attempt). (3) The spec amendments write down design
  choices (injected parts, shared ownership, lease rules, progress counting, GPU cache shape); none loosens a rule,
  tolerance or invariant, so they fit principles section 6. The "shared ownership" amendment is the rule defect 1
  breaks.
- **Verdict.** FAIL. Close defect 1 with tests in the fetch queue and the bundle cache, add the tests in 2 (a) to
  (c), and fix 3; then re-run `bun test src/engine/assets`.

### Attempt 2 (2026-11-17, main loop: orchestrator, Opus 5.5)

- Abort-then-rejoin fixed: the fetch queue drops a shared entry from its map the moment its last caller aborts (and
  `finally` deletes only its own entry); the bundle cache evicts a loading entry at once when its last reference goes,
  and frees a bundle whose files finish decoding after that. A new caller for the same URL or name starts fresh.
- Role check uses `Object.hasOwn` (no prototype keys).
- New tests: a caller after the last abort gets a fresh request (fetch queue) and a fresh load mid-decode, with the
  late decode freed (bundle cache); a dependency that settles after its dependant failed is given back and evicted; a
  lease arriving after the scope's dispose is released once; a blocking bundle whose earlier chunks went to another
  scope is topped up to its full size.
- `bun test src/engine` 88 pass, 0 fail (39 in `engine/assets/`); pinned lint clean; `tsc --noEmit` clean.

### Validation (2026-11-17, Opus re-architect, attempt 2) - PASS

- **Citations.** Unchanged links; `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3179 citations
in 707 files, 37 Covers entries, 0 broken`.
- **Oracle.** Re-run on the current tree (no run record): `bun test src/engine/assets` 39 pass, 0 fail; pinned lint
  no problems in 33 files; `tsc --noEmit -p .` no errors.
- **Frames.** None.
- **Diff.** The attempt-1 defects are closed. Fetch queue: the last caller's abort takes the entry out of the map at
  once, and the settling `finally` deletes only its own entry. Bundle cache: the zero-reference abort evicts at once,
  and a bundle decoded after the abort is disposed rather than cached. Manifest roles use `Object.hasOwn`. My two race
  reproductions, re-run in a `/tmp` copy: the fetch queue's second caller now resolves, with a fresh fetch (2 calls).
  The cache's second acquisition resolves (size 1, references 1, 2 loads), and with a decode that ignores its signal
  the abandoned bundle is disposed. Mutations (19, in `/tmp`): the three that survived before (the late lease after
  dispose, the dependency settling after its dependant failed, the progress top-up) now fail tests, and so do the
  new fixes (removing the abort-time delete or evict, or the dispose of the late decode). Remaining survivors are
  minor and need no change for this attempt: the `isAborted()` guard (observably the same, since a browser fetch
  rejects with `AbortError`), the identity check in the fetch queue's `finally` (without it a third caller would
  start a duplicate request, never a wrong result), and `Object.hasOwn` versus `in` (no regression test).
- **Schema agreement test.** Not required. The hand check agrees with both v1 schemas by reading, and the schemas are
  versioned and never loosened (asset-bundles.md). A differential test (the same documents through the TS check and
  the schemas) stays a recommended follow-up for the first schema change.
- **Verdict.** PASS.
