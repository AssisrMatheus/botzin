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

- [x] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [x] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [x] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [x] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370g"; owner answers and
orchestrator defaults in [T-370](../open/T-370-match-scene.md)):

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

### Validation 1: 2026-11-18, re-architect (batch validator, wave 2)

- **Verdict:** FAIL on test strength, mutants 71/83 (equivalent D47, D54; survivors D05, D06, D08, D16, D17, D18, D34, D42, D58, D64). The cut matches the body line by line; the rename changed only names; `place` and `weaponModelFor` (P1) are gone from the allocation record. Findings: `work/par/val-w2/findings.md`; fixed oracle: `work/t382/oracle/`.

### Attempt 1, fixes after Validation 1: 2026-11-18, re-analyst

- Tests only (`driver.test.ts`); `driver.ts` unchanged. The fakes now record: lighting `register` options, shadow
  `acquire` calls, the projectile shape's `flight` argument, the animator's pin threads, item loads started.
- Pins by finding: 2 (D05, D06, D08) all 200 ids of both lists compared against 1..200; 3 (D16, D17) an item is
  registered `{cast, receive}` = `{true, true}`, a projectile `{true, false}`, each once over three places; 4 (D18) new
  case `shadowBounds` undefined with `shadows` present: no acquire (and one acquire with bounds); 5 (D34) `url` equals
  the full expected url and does not contain the key; 6 (D42) `flight` = `[-sin(yaw)cos(pitch), cos(yaw)cos(pitch),
sin(pitch)]` at yaw 0.5, pitch 0.25; 7 (D58) a failed item load, three places with new items, one load started (the
  body before the cut, `0475bda` match-engine.ts:1188-1191, left `itemShape = null` and never retried: `driver.ts` does
  the same); 8 (D64) pin carries `rootPosition` 0.2 and `imagePosition` 0.3.
- Kill evidence: each of D05 D06 D08 D16 D17 D18 D34 D42 D58 D64 applied by hand to `driver.ts` fails a test
  (`work/par/w2fix/kill.py`); all 10 killed, none claimed equivalent.

### Validation 2: 2026-11-18, re-architect (batch validator, wave 2, last pass)

- **Verdict:** PASS, mutants 81/83 (equivalent D47, D54); the new tests are honest and add no `mock.module` (`work/t382/oracle/run-3.log`).
