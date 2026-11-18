# T-392: A released sim, checked; the dev assets index

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `integrity.test.ts` PASS; `pnpm --filter @botzin/release start check --root work/cdn` PASS on the new version; an `e2e/versions.ts` case: the match plays the released sim from `tooling/release serve` to tick N, and the same with one byte of `content.json` changed in a copy stops with an error naming `IntegrityError` before tick 0; a dev page with a broken `/__dev/assets/dev/index.json` stops at boot like a released one.
- **Attempts:** 0/3
- **Places** (T-377 Validation 1): `renderer/dev-assets.ts` (the `/__dev/` fetch helpers). `render-kit/world/environment.ts`
  and `render-kit/world/static-view.ts` import it; with the dev assets index it moves to `engine/assets/` (or the kit
  reads through the asset scope), so the kit imports nothing from `renderer/`.
- **Depends on:** T-366 unblocked, T-389.
- **Parent:** T-370

## Objective

the two T-366 deferrals and the republish. Owner Q2 answered (a dev build loads `?sim=<version>` from the local CDN; world_1 alone); Q3 by the orchestrator default in T-370.

## Done when

- [ ] The active-match record carries the match's own assets, client and sim versions, each in its field, pinned by a test that fails when two are swapped (T-366 mutant #189)
- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370q"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Goal:** the two T-366 deferrals and the republish. Owner Q2 answered (a dev build loads `?sim=<version>` from the local CDN; world_1 alone); Q3 by the orchestrator default in T-370.
- **Creates / changes:** the local CDN sim republished as a new version declaring frame layout 2 (`release sim
--frame 2`, world_1 alone, owner Q2); `scenes/match/sim/sim-files.ts` fetches `release.json`
  from the sim base for a released version and runs `verifySimFile` on every file before `loadSimWasm`; an
  `IntegrityError` fails the scene; the dev server serves `/__dev/assets/dev/index.json` and the dev boot check
  validates it (Q3 default: this child's write list widens to `apps/game/astro.config.mjs` and `engine/engine.ts`, after T-366 is unblocked and committed).
- **Depends on:** T-366 unblocked, T-389.
- **Oracle:** `integrity.test.ts` PASS; `pnpm --filter @botzin/release start check --root work/cdn` PASS on the new
  version; an `e2e/versions.ts` case: the match plays the released sim from `tooling/release serve` to tick N, and the
  same with one byte of `content.json` changed in a copy stops with an error naming `IntegrityError` before tick 0;
  a dev page with a broken `/__dev/assets/dev/index.json` stops at boot like a released one.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

- **From T-379 (Validation 1, owner Q17):** `shell/Game.tsx` still reaches the match only inside
  `import.meta.env.DEV && url.match !== null`, because a production page has no assets to load. The registry entry is
  in every build already. When this task gives a build published assets and a checked sim to load, remove the `DEV`
  gate (the match must work in the development and the production build) and replace the pinned production-exclusion
  expectations (`sim/scripted-aim.test.ts`, `renderer/dev-camera.test.ts`) by what a production build may still not
  contain (the scripted inputs, the dev camera, the lever registry).

## Questions

## Attempt log
