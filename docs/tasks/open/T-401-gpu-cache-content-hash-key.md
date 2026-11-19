# T-401: GPU content cache keyed by the bundle's content hash

- **Goal:** G5
- **Agent:** re-analyst
- **Oracle:** unit tests of `engine/assets/gpu-cache.ts` and `render-kit/shapes/shape-template.ts` show two URLs with
  the same content hash share one cache entry and one upload, and one URL whose bundle hash changes gets a new entry;
  `e2e/run.ts --mode restart --reload` keeps T-390's GPU counters flat (real GPU, through `run-record`).
- **Attempts:** 0/3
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
