# T-382: The driver: entities and placement

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `driver.test.ts` (appeared/disappeared lists over three snapshots; a dropped entity releases its shadow and shape once; `weaponModelFor` returns the same template for the same key and starts one load); `--only dev:match`, `--only dev:animation`, `--only dev:pose`, `--mode restart`; allocation oracle (`place`, `weaponModelFor` sites gone).
- **Attempts:** 0/3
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
