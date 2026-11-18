# T-382: The driver: entities and placement

- **Goal:** G1
- **Agent:** re-analyst (Sonnet, scope-only worktree; owner method 2026-11-18); validator: re-architect
- **Oracle:** `driver.test.ts` (appeared/disappeared lists over three snapshots; a dropped entity releases its shadow and shape once; `weaponModelFor` returns the same template for the same key and starts one load); `--only dev:match`, `--only dev:animation`, `--only dev:pose`, `--mode restart`; allocation oracle (`place`, `weaponModelFor` sites gone).
- **Attempts:** 1/3
- **Depends on:** T-380.
- **Parent:** T-370

## Objective

The driver: entities and placement.

## Done when

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370g"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Creates:** `scenes/match/driver.ts` `createMatchDriver(…)` (name clash with `sim/match-driver.ts`: rename that one
  `sim/tick-driver.ts` here): `EntityObject`, `createEntity`, `dressItem`, `weaponModelFor` (**P1**: one
  `startWeaponLoad(mounted, shape)` with no closure over `mounted` per call), `place` and `dropIfGone`, `releaseHolder`,
  `applyDevPose`, `stepEntity`, `holderOf`, `presentation` (lines 775-811, 828-838, 895-897, 1453-1462, 1552-1864,
  2305-2320). Appeared and disappeared ids filled into two preallocated lists per tick (render-kit.md "Appeared and
  disappeared"); views still built on first sight.
- **Stays:** `bot-animator.ts` as is; the plates' inputs are written by the driver into the HUD's plate store through
  one capability.
- **Depends on:** T-380.
- **Oracle:** `driver.test.ts` (appeared/disappeared lists over three snapshots; a dropped entity releases its shadow
  and shape once; `weaponModelFor` returns the same template for the same key and starts one load);
  `--only dev:match`, `--only dev:animation`, `--only dev:pose`, `--mode restart`; allocation oracle (`place`,
  `weaponModelFor` sites gone).
- **Allocation sites:** P1.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log

### Attempt 1 (re-analyst, Claude Sonnet, 2026-11-18, worktree work/wt/t382)

- Cut `EntityObject`, `createEntity`, `dressItem`, `weaponModelFor`, `place`, `dropIfGone`, `releaseHolder`, `applyDevPose`,
  `stepEntity`, `holderOf`, `presentation` (and the dev pose, bots-visible and plate-name state) out of `renderer/match-engine.ts`
  into `scenes/match/driver.ts` `createMatchDriver`. GPU parts come in as capabilities (bot model + animator, shadows, effects'
  projectile, lighting, loaders, plate/label sinks, scene); no shell import. `bot-animator.ts` unchanged.
- P1: `weaponModelFor` holds no closure; the load is `startWeaponLoad(mounted, shape)`. Cause of the old site: the captured
  `mounted` made V8 allocate a 520 B context on every call. Both the `place` and `weaponModelFor` sites are gone from the allocation record.
- Appeared/disappeared: `lists` (two `Int32Array`s + counts), emptied when `snapshot.tick` changes; grow by doubling when full.
- Dispose: `dispose` also frees loads still running (model freed on arrival). Added `dev` as a dep instead of `import.meta.env.DEV` in the driver.
- Renamed the tick driver's factory `createMatchDriver` -> `createTickDriver` (file was already `sim/tick-driver.ts`), with its tests, `sim-loop.ts`, comments.
- First allocation run showed a new site `driver.ts stepEntity` (32.7 B/frame) from `?? 0` reads of a one-element cell; the step seconds are
  a plain field (`stepTime.seconds`) again, as in the body.
- Tests: `driver.test.ts` (36). Hand-mutated 20 rule lines (lists, releases, seen epoch, plates, dev-only override, pose pin, load start,
  disposed flag, blend, step); each fails a test (one equivalent line, `listTick = -1` in clear, was removed).
- Checks: tsc, eslint (touched files + sim/), `bun test src/scenes/match` PASS; real GPU (nvidia/ampere) run records in work/t382/runs/.
- Docs patches: work/t382/docs/ (match.md "The driver" section + Covers, glossary, render-kit.md).
- **Merged (orchestrator):** over T-381 (`a6b3fcb`): one overlap in `match-engine.ts`, where `releaseHolder` (now the driver's) and `publishNet` (now the net session's) had both left the body.
