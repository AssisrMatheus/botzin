# T-393: Warm-up hook, debug seam module, `match-engine.ts` deleted

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** the T-370 oracle: `test:e2e`, Classic, MVP, levers PASS on one key, each its own job on the real GPU; the allocation gate shows zero per-frame port allocation for T-370's sites (R8); `--mode restart` back to baseline; seam shape unchanged; doc-links PASS; `git grep match-engine apps/game` empty.
- **Attempts:** 2/3
- **Depends on:** every child above.
- **Parent:** T-370

## Objective

Warm-up hook, debug seam module, `match-engine.ts` deleted.

## Done when

- [x] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [x] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [x] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [x] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370r"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Creates:** `scenes/match/warm-up.ts` (2765-2845, Q7: called through the manager's `warmUp` option or from
  `create`), `scenes/match/debug-seam.ts` (2864-3555 and the GPU timing 2254-2303, dynamic import behind
  `DEBUG_BUILD`); `scenes/match/scene.ts` composes every module; `renderer/match-engine.ts` deleted; `Game.tsx`'s
  `MatchEngine` type import gone. Specs: the match scene spec, `render-kit.md`, `animation.md`, `audio.md`,
  `effects.md`, `camera-rigs.md`, `scene-levers.md`, `pools.md` Covers and statuses; `shell.md` Covers drops
  `match-engine.ts`; file-layout.md moves table marked done.
- **Depends on:** every child above.
- **Oracle:** the T-370 oracle: `test:e2e`, Classic, MVP, levers PASS on one key, each its own job on the real GPU;
  the allocation gate shows zero per-frame port allocation for T-370's sites (R8); `--mode restart` back to baseline;
  seam shape unchanged; doc-links PASS; `git grep match-engine apps/game` empty.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

**Batch boundary B4: this child closes the batch with the T-370 oracle.**

- **From T-385 (owner, 2026-11-18):** the match sets its render-scale cap at create only because the warm-up runs inside the body; when the warm-up moves to the manager, decide again between create and `activate` (owner Q10 says `activate`) and keep the sizes the warm-up renders at. The body's three uses of `scenes/match/render-scale-cap.ts` are pinned by a source-order test in `render-scale-cap.test.ts`; when the body is deleted, that wiring moves into the scene and is unit-tested there, and the source test goes.

- **From T-392 (worker, 2026-11-18):** the dev camera and dev pose parse code (`scenes/match/camera-rig.ts`,
  `scenes/match/driver.ts`) is still in the production bundle; only its markers are gated. Gate it behind
  `DEBUG_BUILD` with the debug seam, and extend T-392's production-exclusion test to it.

## Questions

- **B3 allocation (owner, 2026-11-18, session 8):** the body's remaining real-clock residue at B3 (192.5 B/frame:
  `driver.ts place` 145.0, `match-engine.ts frame` 25.9, `driver.ts stepEntity` 20.7, `createEntity` 0.9; manual
  clock `camera-rig.ts sample` 114.4) is T-400's. T-393's rule 8 checks only that no T-370-owned site grows and the
  scene adds no new site.

**Q-A (render-scale cap, rule 4): keep the cap in `create`, before the warm-up, or move it to `activate` (Q10)?**
Measured from `engine/viewport.ts` (`scale = min(1, cap / dpr)`, `renderer.setSize(cssWidth * scale ...)`) and the
existing viewport test (`render-scale-cap.test.ts`: dpr 2 on 960x540 css, cap 1.75 gives 1680x945, none gives 1920x1080):

| dpr                            | cap in `create` (warm-up renders at) | cap in `activate` (warm-up renders at) |
| ------------------------------ | ------------------------------------ | -------------------------------------- |
| 1.0 or any dpr at most the cap | 960x540                              | 960x540 (equal)                        |
| 2.0                            | 1680x945 (0.875)                     | 1920x1080 (1.0)                        |

The sizes are equal only where dpr is at most the cap. Worker's choice, per the brief ("move only if equal"): the cap
stays in `create`, before the warm-up; its restore is on the scope's disposer from the moment it is held (rule 4 holds).
If the owner prefers `activate`, the warm-up must render at the capped size by another means (the warm-up would apply
the cap itself and `activate` keep it), which is the same line moved.

**Owner answer to Q-A (2026-11-18, session 8):** keep the cap in `create`, before the warm-up; behaviour stays
exact, Q10 is amended for the match, the restore stays on the scope's disposer. Rule 4 is met as built.

## Attempt log

### Attempt 1, re-analyst (Sonnet), 2026-11-18

**Did.** Deleted `renderer/match-engine.ts` (1,943 lines) and composed its remains in `scenes/match/`:
`scene.ts` (`composeMatch` over an injectable `matchModules` record), `frame.ts` (frame and draw, `MatchCells`),
`tick-fanout.ts`, `activation.ts` (activation and viewport sync), `teardown.ts` (`createDispose`, `createFailBoot`),
`warm-up.ts`, `footprint-textures.ts`; `gpu-timing.ts` and `debug-seam.ts` are dynamic imports behind `DEBUG_BUILD`
(the timing behind `import.meta.env.DEV`). `Scene.warmUp(signal)` is new and `engine.ts` passes it to the manager's `warmUp`
option (Q7). `camera-rig.ts` and `driver.ts` take the dev camera's and dev pose's parsers as deps, handed over by
`debug-seam.ts` only; a production build holds no parser. The shell's debug handle types its seams locally (the zone
rule forbids importing the scene).

**Render-scale cap (rule 4): left before the warm-up.** The cap sets the renderer to `min(1, cap / dpr)` of the device
size; moving it to `activate` would render the warm-up at the full device size wherever dpr is above the cap (dpr 2,
cap 1.75: 1680x945 against 1920x1080; `render-scale-cap.test.ts`, last test, measures both). At dpr at most the cap the
sizes are equal (the harness runs at DPR 1). Not equal in general, so it stays in `create`; the restore is on the
scope's disposer from the moment it is held. Question for the owner in `questions.md`.

**Tests.** Source-order tests of the deleted body are gone (`renderer/match-engine.wiring.test.ts`,
`scenes/match/audio-wiring.test.ts`, the source blocks of `render-scale-cap.test.ts` and `shape-loaders.test.ts`; the
other readers of the file were repointed). New: `scene.compose.test.ts` (29: boot order, pools, cap, effects, sound,
net, HUD, failed start frees the sound before the effects, scope disposer), `frame.test.ts`, `tick-fanout.test.ts`,
`activation.test.ts`, `teardown.test.ts`, `warm-up.test.ts`, `debug-seam.test.ts` (production exclusion included),
plus gate tests in `camera-rig.test.ts` and `driver.test.ts`. `bun test src`: 2036 pass, 1 fail:
`renderer/loaded-world.test.ts`, which needs `agent-browser` on PATH (unrelated to the change).

**Hand mutants** (`/tmp/t393/mut.py`, 51 run, each reverted; killed unless noted): warm-up: one of the two draws
removed, ball and weapon culling, ball and weapon removal, HUD warm, idle await, abort check, manual clock, stack render,
weapon load; engine hook and scene hook removed, signal replaced; cap: disposer, first applyViewport, the cap re-apply in
`applyViewport`; activation: HUD activate, ready, detach of bus, resize and controls; teardown: world, HUD, sound,
effects, tracker releases and the built list cleared; tick: sound, effects, reset, stepped effects; frame: effects age,
lightning, aid, sync filter, rig update, driver step, delta clamp; scene wiring: peaks, lightning rules, attach
emitters, audio water, blimp inverted, net versions, seam gate, parser hand-over, rig parser, script gate, thunder,
loaders lighting. One survivor on the first pass, `disposer.add(matchRig.dispose)` removed; fixed with the test "holds the
camera rig's release" in `scene.compose.test.ts`.

**Checks (final tree, real GPU, `work/t393/runs/`):** `--mode restart --reload` PASS, `--mode restart` PASS, Classic
`--rows 1` PASS, `bun lint --no-script` clean, `tsc --noEmit` clean, `git grep match-engine apps/game` empty.
`e2e/versions.ts`: 15 checks, FAIL on the five release-tool cases that print "CDN root escapes work/" (the worktree's
`work/` is a link, so the tool's `work/` containment check fails); the match checks (record, sim integrity, dev index) pass.
Re-run `versions.ts` in the main tree.

**Allocation (rule 8; owner: the ~190 B/frame residue is T-400's).** Baseline `t393-alloc-base` and after
`t393-alloc-after`, same harness: the body's `frame` (`match-engine.ts:689`, 25.0 B/frame) is now `frame.ts:83 frame`
(21.5 B/frame); `scene.ts` has no site; the driver's and rig's sites are the T-400 residue and did not grow
(`driver.ts place` 153.2 to 136.0, `stepEntity` 25.8 to 20.7, `camera-rig.ts frame` 78.3 to 80.0, `sample` 110.3 to 115.3).
The other differences in the lists are sub-1 B to 13 B sites of other modules that move between runs. The run reports
FAIL (`game e2e`) in both, as the accepted list does not cover these sites.

**Doc mentions of `match-engine` left outside `apps/game`** (historical prose, not edited by this patch except the specs in
`spec-patches.md`): ADRs 0015, 0017, 0018, 0019, 0021, 0031 (their "port today" snapshots), `docs/architecture/levers.md`
lines 68 and 77 (the Inspector is private to `scenes/match/scene.ts`; `tone-grade.ts` loads behind `DEBUG_BUILD` in
`scenes/match/debug-seam.ts`), `docs/best-practices/threejs.md:382` (`recordGpu` now in `scenes/match/gpu-timing.ts`),
`docs/mail/*` and `docs/tasks/done/*` (history).

### Validation 1 verdict (re-architect V5, 2026-11-18, session 8)

- **FAIL, test gaps.** Mutants 50/82 (`work/t393/oracle/run-1.log`): 29 wiring mutants of `scenes/match/scene.ts`
  survive (`scene.add` of decals, cannon effects, world emitters and replicas; closures handed to modules; the restart
  order; the warm-up's `latest`/`worldEmitters`; four dispose parts); R8-01..03 are browser-only allocation mutants.
  Also: `shader-warm-up.md` describes a warm-up group the match does not use (the old body's warm-up is kept exactly),
  `engine/index.md:12` still names `match-engine.ts`, and `Game.tsx` casts the seam from `unknown`. Order of effects
  against `2574738` kept; rule 8 met (`frame.ts frame` 21.5 to 24.1 B/frame, no T-370 site grew, no new frame-path
  site). Fix pass: the same worker, attempt 2. Reply: `work/par/val-v5/verdict.md`.

### Attempt 2, re-analyst (Sonnet), 2026-11-19, worktree `work/wt/t393fix/` at `b64623d`

**Findings 1 to 5 (29 surviving wiring mutants in `scene.ts`): closed.** `scene.compose.test.ts` now records what the
fake scene receives (`add`), runs the loaded emitters, replicas and debug parts through fakes, and calls every closure
the scene hands its modules: the trajectory aid load, the cannon additive state and `setEnabled`, the emitters' `exact`,
`drawable`, `area` and `surfaceZ`, the footprint `hooks.add`, `shake`, the sim loop's `onTick`, `onFail` message,
`inputs` and `look`, the rollback driver's `onTick`, keys, session and input source, `halted` (paused and manual
clock), `publish`, `onReliable`, the driver's `labels` and `plates`, `sendReliable` with and without a link, the
restart order (`ticks.clear` is recorded: sim reset, clear, leak), the warm-up's `latest` and `worldEmitters`
identities, `stopMatch`, the ball's release (geometry and material `dispose` events), and, with a debug session, the
Inspector and tracker identity in the dispose parts, the seam's inputs, the parser hand-over and `populateInspector`
before the first `applyViewport`. To make the debug parts testable without the build gate, the scene's four debug-only
loads moved into `loadDebugParts` (still `import.meta.env.DEV` and `DEBUG_BUILD` gated, still dynamic imports) and
`readWorldEmitters` joined `matchModules`; the source-text gate tests were repointed to the new place.

**Finding 8:** the seam's `match` object goes through `checkedMatchSeam<Seam extends DecalDebugSeam & SimDebugSeam>`
(a generic identity: `satisfies` refuses the seam's extra members), and `Game.tsx`'s local `MatchSeams.match` has that
type, so the `as` casts are gone.

**Finding 6:** `warm-up.test.ts` "presents nothing" renamed to "the reveal frame is one stack render with no HUD render
of its own (the two draws before it are frames the match presents)"; the `shader-warm-up.md` paragraph is in
`attempt-2-specs.md`. **Finding 7:** patch for `engine/index.md:12` in the same file.

**Proof.** `tooling/mutate` on the 29 survivors (all of them except the R8-01..03 allocation mutants), root
`work/wt/t393fix`, 4 shards, `work/t393fix/mutate-1/`: killed 29, survived 0, "PASS mutate: every mutant killed".
Final tree: `bun test src` 2076 pass, 1 fail (`renderer/loaded-world.test.ts`, needs `agent-browser` on PATH, as in attempt 1),
`bunx tsc --noEmit -p .` clean, `bun lint --no-script src e2e` clean, `git grep match-engine apps/game` empty,
`--mode restart --reload` (record under `work/t393fix/runs/`).

### Validation 2 verdict (re-architect V6, 2026-11-18, session 8)

- **PASS.** Pinned root `2c0ff07`, fixed oracle rerun unchanged: 85/88 (`work/t393/oracle/run-2/results.txt`); all 29
  run-1 test-gap survivors KILLED; R8-01..03 browser-only allocation mutants; V6-01/02 (the orchestrator's production
  `MODE` return deleted or inverted) survive unit tests and are KILLED by the production-bundle check
  (`work/t393/oracle/run-2-bundle.log`: 23 files, 9 hits). `checkedMatchSeam` is a real compile-time check (V6-T1/T2
  fail `tsc`). Rule 8: no T-370 site grew beyond sampling noise, the scene adds no frame-path site
  (`work/par/val-v6/alloc-cmp.txt`). Three non-blocking findings (the warm-up header comment, `scene-levers.md` Covers
  for `loadDebugParts`, the dev-inspector import regex) fixed by the orchestrator in the main loop. Reply:
  `work/par/val-v6/verdict.md`.

### Closed (orchestrator, 2026-11-18, session 8)

- Validation 2 PASS (V6). B4 on `2c0ff07` (key `2c0ff07-bf95c8bd9381ab61`, real GPU, `work/orch-1118c/b4-*.out`): Classic 10/10, MVP 7/7, levers PASS, `--mode restart --strict` PASS, `--mode restart --reload --strict` PASS, test:e2e 232 ok with only the two `[dev] allocation` checks failing (the residue the owner put on T-400 at B3). `git grep match-engine apps/game` empty; doc-links PASS (128 Covers entries).
- Found on the way and fixed in the main loop: `world.ts` and `loadDebugParts` shipped debug-only chunks in production
  once the match was in every build (`b64623d`, `2c0ff07`); the production `?match` checks now expect the boot stop
  (owner Q17).
