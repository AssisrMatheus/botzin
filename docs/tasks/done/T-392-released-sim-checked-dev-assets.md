# T-392: A released sim, checked; the dev assets index

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `integrity.test.ts` PASS; `pnpm --filter @botzin/release start check --root work/cdn` PASS on the new version; an `e2e/versions.ts` case: the match plays the released sim from `tooling/release serve` to tick N, and the same with one byte of `content.json` changed in a copy stops with an error naming `IntegrityError` before tick 0; a dev page with a broken `/__dev/assets/dev/index.json` stops at boot like a released one.
- **Attempts:** 1/3 (rules `work/t392/oracle/rules.md`)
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

### Attempt 1 (re-analyst worker, Sonnet 5.5, 2026-11-18)

What changed (worktree `work/wt/t392/apps/game`):

- Republished the sim into `work/cdn/sim/2026-11-18-15.31.43` (`release sim --frame 2 --input 1 --map world_1`, clients
  `2026-11-18-8.10.24`); `release check --root work/cdn` PASS. No existing folder touched.
- `scenes/match/sim/sim-files.ts`: `loadSimFiles(map, sim, io)`; a released sim reads `release.json` from the sim base,
  `parseSimRelease`, `simFits` (ABI) before any file fetch, then `verifySimFile` on all four listed files before the
  content is parsed or anything instantiated; `IntegrityError` (message prefixed `IntegrityError:` since the shell shows
  only messages) for hash, size, unlisted or unserved files.
- `engine/versions/compatibility.ts`: a dev client may run a released sim (list skipped), a released client never a dev sim.
- `engine/assets/dev-assets.ts` (moved from `renderer/`; `devManifest` now tolerates a host with no `/__dev/`);
  importers updated; `render-kit/world/kit-imports.test.ts` pins that no kit file imports `renderer/`.
- `engine/versions/release-check.ts` + `build-versions.ts` (`SIM_BASE`, `devAssetsBase`) + `engine.ts`: the dev server's
  `/__dev/assets/dev/index.json` is checked at boot. `astro.config.mjs` serves it and proxies `/sim/` to
  `BOTZIN_SIM_CDN` (release serve has no CORS headers). `.env.example` lists `PUBLIC_BOTZIN_SIM_BASE`.
- `scenes/match/resolve.ts` accepts `dev` or a dated sim. `Game.tsx` DEV gate removed (Q17). `match-engine.ts` (minimal):
  import paths; `loadSimFiles(map, data.params.versions.sim)`; the net session record and the transport `hello` take
  `data.params.versions`; `script` built only under `DEBUG_BUILD`; dev camera/pose markers behind `DEBUG_BUILD`.
- Tests: sim-files, compatibility, release-check, build-versions, resolve, dev-assets, `match-wiring.test.ts` (source pins
  for each body call site, until T-393), production-exclusion tests replaced. `e2e/versions.ts` cases 13-15, `--only sim`.

Body call sites (match-engine.ts), all pinned by `scenes/match/match-wiring.test.ts` as source text (not moved): the
`loadSimFiles` argument and its order before `loadSimWasm`; `versions: data.params.versions` in `createMatchNet`; the same
in `transportPlan.connect`; `const script = DEBUG_BUILD && ...` (also in scripted-aim.test.ts).

Checks (records copied to `work/t392/runs/`):

- `bun run e2e/versions.ts --only sim` PASS 3 checks: released sim to tick 60; one byte of content.json changed ->
  `IntegrityError ... content.json` before tick 0 (seam has no match); broken dev index -> "dev assets index: invalid
  index: missing bundles", no match. Records `601a9d5-634f0b3a8504579e` (before the last two edits) and the final one.
- `--mode allocation` after: FAIL as at HEAD; baseline reused from the orchestrator's record
  `work/wt/t387/work/runs/601a9d5-bf95c8bd9381ab61/t387-allocation-base.log` (copied to `work/t392/runs/base/`), not rerun.
  Site lists in `work/t392/alloc-{base,after}-sites.txt`: no site in a file this task touched; the differences are
  one-sample SINGLE jitter in untouched files (clip-sampler, debris, interpolation, ...). No new failing port site.
- Production build (`astro build`): no dev camera or pose marker, no lever registry, no scripted-input string in the bundle.

Mutants tried (hand-applied, each killed by the named test file): skip hash refusal; drop ABI check; always take the dev
path; ignore a loadReleased error; skip the `release.sim` equality; skip `ReleaseFileError`; ignore a failed file;
hard-code `world_1` terrain name (survived once, test strengthened, killed); dev-fits-dev restored; client list skipped
for a released client; dev index name check; dev index check dropped; `devAssetsBase` always set; `isVersion` removed;
`loadSimFiles(map, 'dev')`; record sim forced to dev; `hello` without versions; `script` ungated; engine without
`devAssetsBase`; Game.tsx DEV gate restored; record assets/client swapped (#189); manifest `ok` check removed.
Script: `work/t392/mutate.py`.

Open / for the orchestrator:

- Production has the match in the bundle but no assets: the match stops at boot with "the dev server has no match
  assets". Dev camera/pose parse code in `camera-rig.ts` and `driver.ts` is still bundled (only the markers are gated),
  reachable only through the debug seam. T-393 should gate them.
- `--only sim` copies the sim folder into `work/t392/cdn` and corrupts the copy (never the real CDN); the corrupted
  version's release.json is edited to name it.
- Hook note: bash heredocs here expand `${...}`; code with template literals was written with the Edit tool.
- Spec patches: `work/t392/docs/docs/specs/{release/versions,game/shell,game/scenes/match,game/engine/asset-loading}.md.patch.md`;
  also fix `renderer/dev-assets.ts` mentions in `render-kit.md` and `asset-bundles.md`. The `allocation-sites.ts` keys
  needed no change (no dev-assets path in it).

### Follow-up for T-393 (from this attempt; orchestrator carries it into T-393's task file)

- Gate the dev camera and dev pose parse code, not only their markers. `scenes/match/camera-rig.ts` (`setDevCamera`,
  `parseDevCamera`, `applyDevCamera`), `scenes/match/driver.ts` (`parseDevPose`, `setDevPose`) and `scenes/match/world.ts`
  import `renderer/dev-camera.ts` / `dev-pose.ts` unconditionally, so that code is in the production bundle (only
  `botzin-dev-camera-seam` and `botzin-dev-pose-seam` are folded away, by `DEBUG_BUILD` consts in `match-engine.ts`).
  It is reachable only through the debug seam. When the body's seam members move into modules, put those members behind
  `DEBUG_BUILD` in one place and let the parse code leave the production bundle; then replace the source pins in
  `scenes/match/match-wiring.test.ts` by a bundle check.

### Round 2 (orchestrator review items 1-5)

- Production-exclusion pins strengthened (`match-wiring.test.ts`: dev camera/pose consts and renamed imports; lever
  registry only behind the debug gate; scripted fire in `scripted-aim.test.ts`; debug seam gate in `dev-camera.test.ts`).
  Added mutants, all killed: markers ungated (x2), `sceneToTorque` and `torqueMatrix` ungated, lever registry gate
  replaced by `true`, `debugPerformance` without `import.meta.env.DEV`.
- Oracle lines in `e2e/versions.ts` (cases 14 and 15 print these as check names): "a released sim with one byte of
  content.json changed stops with IntegrityError naming the file, before tick 0" (copy stopped, `status: error`, overlay
  `IntegrityError: sim ... content.json: SHA-256 ...`, `tick: null`); "a dev page with a broken
  /__dev/assets/dev/index.json stops at boot and starts no match" (overlay `dev assets index: invalid index: missing
bundles`, `tick: null`).

- **Merged by the orchestrator (2026-11-18)** on top of T-390 (`48c6a49`); one import conflict in `world.ts`. On the
  merged main tree the whole `e2e/versions.ts` passes 26 checks, the four CDN cases included (`work/orch-1118b/t392m-versions.out`;
  the worktree could not run them because its `work/cdn` link resolves outside its `work/`). Doc patches applied to
  versions.md, shell.md, match.md, asset-loading.md, render-kit.md and asset-bundles.md.

### Validation 1 verdict (re-architect V3, 2026-11-18, session 8)

- **FAIL, one test gap.** Mutants 36/40 (`work/t392/oracle/run-v3-2.log`): S03 equivalent; P13 pinned in the browser
  by `e2e/versions.ts` (record `work/orch-1118b/t392m-versions.out`); T03 out of scope. P11 survives: the sim base's
  trailing-slash trim in `sim-files.ts` is untested (`PUBLIC_BOTZIN_SIM_BASE=https://cdn/sim/` would fetch
  `.../sim//<v>/release.json` without it). Release check of `work/cdn` PASS. Fix worker: Codex `t-390-fix`.

### Attempt 2 (Codex re-analyst, 2026-11-18): READY FOR VALIDATION

- Tests only: `sim-files.test.ts` checks that a `/sim/` base fetches `release.json` and every listed file under `/sim/<version>/`. Spec unchanged; no production changes.
- Hand-applied and reverted P11; the trailing-slash test failed on the malformed release URL (`work/t390fix/hand-t392-P11.log`).
- Final-tree mutation oracle: P11 KILLED (`work/t390fix/mutate-t392-f2.log`, `work/t390fix/mutate-t392-f2/results.txt`).
- Final-tree checks from `apps/game`: three touched test files 44 pass (`work/t390fix/tests-f2.log`); `bunx tsc --noEmit -p .` PASS (`work/t390fix/tsc-f2.log`); `bun lint --no-script` on the three files PASS (`work/t390fix/lint-f2.log`). No oracle, production, or golden changes. Open: none.

- Merged by the orchestrator (main loop); the 44 tests pass on the merged tree. Second pass: validator V4.

### Validation 2 verdict (re-architect V4, 2026-11-18, session 8)

- **PASS.** Mutants 37/40: P13, S03, T03 as in pass 1. P11 killed. Pinned root `2a1dcfa`, fixed oracle rerun unchanged (`work/t392/oracle/run-2.log`). Full reply:
  `work/par/val-v4/verdict.md`.

### After close: B4 levers (orchestrator, main loop, 2026-11-18, session 8)

- B4's levers suite failed on `6039689`: the production bundle held `_astro/planted-leak.*.js`
  (`botzin-planted-leak`). Cause: since T-389, `scenes/match/world.ts` gates its debug-only dynamic imports on
  `inputs.debugBuild ?? DEBUG_BUILD`, which does not fold to `false` at build time; it shipped once this task made
  `Game.tsx` reach the match in every build (Q17), and no levers run was in this task's merged-tree checks. Fixed in
  the main loop by folding on `import.meta.env.MODE !== 'production'` first (`work/orch-1118c/fix-levers.out`).
