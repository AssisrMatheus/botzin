# T-401: GPU content cache keyed by the bundle's content hash

- **Goal:** G5
- **Agent:** re-analyst
- **Oracle:** unit tests of `engine/assets/gpu-cache.ts` and `render-kit/shapes/shape-template.ts` show two URLs with
  the same content hash share one cache entry and one upload, and one URL whose bundle hash changes gets a new entry;
  `e2e/run.ts --mode restart --reload` keeps T-390's GPU counters flat (real GPU, through `run-record`).
- **Attempts:** 1/3
- **Depends on:** T-390 (cache), asset bundles with content hashes (`specs/game/engine/asset-bundles.md`)

## Objective

The GPU content cache keys shape sources by the asset bundle's content hash instead of the shape URL.

## Done when

- [ ] The cache id comes from the bundle manifest's content hash where one exists; the URL key stays only as a
      fallback for dev content without a manifest, and says so
- [ ] `asset-loading.md` "GPU content caches" drops its `HYPOTHESIS` on the key, and the `shape-source.ts` comment
      that names T-392 as the owner of the switch names this task instead
- [ ] The oracle passes

## Notes / evidence

- Filed from validator V3's finding 7 on T-390 (2026-11-18, session 8): the URL key through `idOf(url)` meets T-390
  rule 3's mechanics (an integer id, views hold the template) and `asset-loading.md` marks it `HYPOTHESIS`, but the
  content-hash key that `render-kit/shapes/shape-source.ts` names as T-392's did not land there (T-392 handled the
  released sim, not asset bundles), so no task owned the switch.

## Questions

## Attempt log

### Attempt 1: 2026-11-19, re-analyst (Codex, then Sonnet after Codex ran out of credits)

- **Tried:** Added a pinned-index/manifest file-hash lookup (`engine/assets/file-hashes.ts`), a dev-only shape manifest
  in `astro.config.mjs`, and hash-keyed shape source leases with URL fallback only for missing dev entries. A released
  file absent from the manifest fails. Moved URL-dependent detail pruning and rig extraction into each cloned template,
  so identical bytes loaded from differently named URLs keep each URL's former detail choice. No match call sites changed.
- **Unit checks:** 31 focused tests PASS; game workspace `pnpm --filter @botzin/game test` PASS (2,088 pass, 2 skip).
  Changed-file `bun lint --no-script` and game `tsc --noEmit` PASS; `pnpm format:check` PASS.
- **Hand mutants:** `work/t401/mutations.log`: rule 1 URL key and manifest value pinned by `shape-source.test.ts` and
  `file-hashes.test.ts`; rule 2 constant hash by `shape-source.test.ts`; rule 3 fallback by existing source lease test;
  rule 4 extra lookup by lookup-count assertion in `shape-source.test.ts`; rule 5 removed release by source lease test;
  rule 6 added render-kit import by `gpu-cache.test.ts`; rule 7 removed spec citation by `shape-source.test.ts`.
  All eight mutants were killed. The spec paragraph and Covers additions are supplied as docs patches.
- **Limitations:** repository `pnpm lint` failed on pre-existing `wasmtime 50.0.1` RustSec advisories in `Cargo.lock`
  (including RUSTSEC-2026-0566 and -0572); updating the lockfile is outside this task's allowed paths. `pnpm test`
  failed because this sparse worktree excludes `docs/research/game-rules.md`, which the game-schema tests include at
  compile time; adding docs to the worktree is outside the allowed paths. Full `pnpm typecheck` and `format:check` passed
  before the final lookup adjustment; the final game typecheck passed.
- **Covered specs:** `asset-loading.md` covers engine assets, `render-kit.md` covers shapes, and `shell.md` plus
  `release/versions.md` cover `astro.config.mjs`. Their patches and the `asset-bundles.md` Covers patch are under
  `work/t401/docs/`. The shell's route contract remains unchanged.
- **Browser oracle:** PENDING.

#### Continued by the Sonnet re-analyst (same attempt)

- **Reviewed** attempt 1's code against rules 1-7; kept it. One change: `createFileHashLookup` now keeps a resolved
  released manifest (immutable) instead of refetching the index per shape; dev still refetches (the index changes).
- **Pins:** rules 1-2 `shape-source.test.ts`, `file-hashes.test.ts`; 3 fallback test; 4 lookup-count test; 5 source
  lease test; 6 `gpu-cache.test.ts`; 7 citation test (mutation log `work/t401/mutations.log`, 8/8 killed).
- **Runs on final files:** 91 unit tests PASS, tsc and lint PASS; `t401-restart` (`--mode restart --reload --strict`) 1/1 PASS;
  `t401-classic` exit 0. Records copied to `work/t401/runs/`.
