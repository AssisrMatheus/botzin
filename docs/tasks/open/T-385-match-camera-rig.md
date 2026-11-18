# T-385: The match camera rig

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `camera-rig.test.ts` additions (aspect follows a viewport change; a cut snaps); `--only dev:camera`, `--only dev:follow`, `bun run e2e/waiting-camera.ts`; allocation oracle (the `rig.advance(delta / 1000)` boxing of P3 gone: delta in a cell).
- **Attempts:** 0/3
- **Depends on:** T-382.
- **Parent:** T-370

## Objective

The match camera rig.

## Done when

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370j"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Creates:** the match rig in `scenes/match/camera-rig.ts` with the camera-rigs.md contract (`camera`,
  `update(info)`, `cut`, `onCameraChange`, `dispose`), absorbing lines 840-871, 1099-1199, 1866-2093: director, rig
  target, `routeLook`, `frameCamera`, `placeCamera`, `eyeOf`, dev camera and focus, FOV and aspect (viewport through the
  context). Reads entities through `driver.holderOf`; shake through the effects' `applyShake`.
- **Depends on:** T-382.
- **Oracle:** `camera-rig.test.ts` additions (aspect follows a viewport change; a cut snaps); `--only dev:camera`,
  `--only dev:follow`, `bun run e2e/waiting-camera.ts`; allocation oracle (the `rig.advance(delta / 1000)` boxing of
  P3 gone: delta in a cell).
- **Allocation sites:** rest of P3.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log
