# T-274: The e2e inspector and real-time-loop checks pass again

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `bun run e2e/run.ts` (default mode) passes 3 runs in a row on HEAD under the locks, with the cause of
  tonight's four failures found by bisecting the night's commits on exported trees and fixed (not masked): the inspector's
  frame reads back deterministically with the panel attached, restoring its controls gives the baseline frame bit for
  bit, the interpolation toggle check passes, and the real-time loop feeds time at the expected rate; Classic 10/10 and
  restart `--strict` unchanged.
- **Attempts:** 3/3
- **Depends on:** none

## Objective

The closing suites of 2026-11-12 (`work/s-1112x/e2e.log`, HEAD `16eeddc`) failed four e2e checks that passed on
2026-11-11 (`work/s-1111e/`): `[dev] match: real time drives the fixed 32 ms loop` (47 ticks from 1533 ms fed in 4043 ms
elapsed), and three `[dev] inspector` checks (frame not deterministic with the panel attached; restoring controls does not
give the baseline back; the interpolation toggle check). `HYPOTHESIS`: T-112's per-frame terrain LOD update (its pixel
error depends on the viewport, which the panel changes; its CPU cost in the browser is unmeasured) or another per-frame
change of the night (T-231 cloud scroll, T-261 emitter box, T-264 interiors).

## Done when

- [x] Commit that broke each check found (bisect on exports): `802e1b0` (T-245), all of them
- [x] Fixed; e2e 3/3; Classic and restart unchanged (validator re-run pending)

## Notes / evidence

- `work/s-1112x/` (closing suites), `work/rebless-1112b/` (export pattern: `git archive <sha> apps/game` plus symlinks).

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Reproduced** on HEAD `16eeddc` (`bun run e2e/run.ts --mode inspector`: the determinism and restore checks fail; the
  interpolation check is flaky, it failed on 236de54 and in one full run and passed alone). Two causes, one commit.
- **Bisect** (exports under `work/t-274/<sha>/`, the app tree at each commit against the live packages; inspector group, and
  `--only dev:match` for the loop). `e5b160c` PASS, `78343af` PASS, `1096b6a` PASS (loop: 86 ticks / 2783 ms fed),
  `802e1b0` FAIL (inspector; loop 47 ticks / 1533 ms), then FAIL on `d27de0c`, `6a373eb`, `236de54`, HEAD. So the breaking
  commit is `802e1b0` (t-245 sky bans blend on encoded 8-bit values) for the readback checks and the loop check. T-112
  (`9e1291e`) is not a cause: HEAD with `createLod` forced off still failed the inspector checks (and LOD cut the triangle
  count 139081 to 28609).
- **Cause 1, readback (inspector determinism, restore, interpolation):** the ban material samples the box along the fragment's
  ray with the face chosen per fragment (`rayFace`). A pixel quad that straddles a box edge has implicit derivatives that jump
  between two faces' uv mappings, so the mip level at those pixels was not stable. A diagnostic edit of the e2e check on a
  HEAD export (two `capture(1)` frames compared) showed 8 pixels in column x = 545 (y 212..239, max 16 per channel) differing;
  with `.level(0)` they were 0. The sky faces have 9 mip levels (`work/converted/data/skies/sky_01.ktx2`), so `.level(0)`
  would change non-seam pixels; the fix gives the ban samples exact gradients instead (`slope`, `texture.grad`).
  `skyBans.encodedBlend` off made the check pass too (the uniform mix then ignores the sample).
- **Cause 2, loop:** the shared `skyTexel` ran the box fetches for fragments the clip then discarded, and the view-ray
  expressions (`direction`, `sideAxis`, `coords`) were plain nodes inlined at every use. Replacing the box with a constant
  colour on the 802e1b0 export took the 4 s window from 9 frames to 15, so the box shader was the cost (the bans alone: 9 to 10).
  The match page renders on SwiftShader (CPU), so shader work shows directly in the frame time.
- **Fix** (`apps/game/src/renderer/sky.ts` only): `direction`, `sideAxis` and `coords` are variables (`toVar`); the box discards
  clipped fragments (`drawnFace`) before any fetch, as before 802e1b0; the ban path samples through `makeSkyTexel(true)`: exact
  gradients, one fetch per fragment via an `If`/`ElseIf` chain, the alpha-0 discard first. The box path keeps implicit
  derivatives, so its pixels are unchanged. No oracle, golden or tolerance was edited.
- **Results:** `bun run e2e/run.ts` x3 exit 0 (`work/t-274/final-{1,2,3}.log`; the loop check 71 ticks from 2283 ms fed in about
  4035 ms, 12 alphas, each run; the threshold is 2018 ms, so the margin is 13%); Classic 10/10 (`work/t-274/classic.log`);
  restart `--strict` 1/1 PASS (`restart.log`); completion line green (`completion.log`, 1100 game tests).
- **Not measured / open:** the loop margin is 13%; 1096b6a gave 2783 ms, so about 480 ms of the 4 s window is still lost to
  other commits of the night (the box fetches are the remaining cost; a smaller loop window cost is a later optimisation).

### Validation (re-architect Opus, 2026-11-12)

**Verdict: FAIL (not done). The two causes are fixed, but the interpolation toggle check still fails intermittently.**
Run on HEAD `1274c63`, with a clean `apps/game` tree, under the locks. Logs are in `work/t-274-val/`. No source edits.

- **Diff: PASS.**
  - The ban gradients are the exact quotient-rule derivatives of the box mapping, `d(n/a) = (dn·a - n·da)/a²`, scaled by `0.5(hi-lo)` and `0.5(vMax-lo)`. `da` uses the sign of the axis component that `rayFace` takes, so away from face edges they equal the implicit derivatives to first order.
  - The box path keeps its implicit derivatives and now discards on `drawnFace` before any fetch.
  - three r186 emits `diagnostic(off, derivative_uniformity)`, so `dFdx`/`textureSampleGrad` inside the `If` chain compile.
  - The commit touches only `sky.ts` and this file. The goldens (`work/t-091/classic-golden-*`, 04:56) predate it.
- **e2e x2:**
  - Run 1 (`e2e-1.log`): exit 1. One FAIL, `[dev] inspector: interpolation toggle …` (alpha 0.5/0.5, so a hash clause failed). Determinism and restore were `ok`.
  - Run 2 (`e2e-2.log`): exit 0.
  - Loop check in both runs: 71 ticks, 2300 and 2283 ms fed (threshold `0.5 × elapsed`, 2025 and 2018 ms), margin 12-13%.
- **Classic: 10/10** (`classic.log`). Row 1 is 0 LSB on shot and tick0.
- **Completion line: exit 0** (`completion.log`; lint, format:check, typecheck, test).

**Findings.**

- (a) The interpolation flake is not explained by cause 1. It failed in this run while the determinism check passed. In the attempt's own logs it also failed on `236de54`, `6a373eb`, `head-off` (LOD off) and `full-1`, and never on the single runs before `802e1b0`, which is too few to clear them. The check's detail prints only the alphas, so it does not show which clause failed: `blendBack === withBlend` (nondeterminism) or `withoutBlend !== withBlend` (the toggle moved nothing).
- (b) The loop margin is not robust. Frames on SwiftShader exceed `MAX_FRAME_MS` (250, `match-engine.ts:242`), so `fedMs` grows by about 250 ms per frame, and the margin is one capped frame. One slower frame under host load fails it. `fed` is also the driver's cumulative total (`t0.fed` is read and not subtracted), so the check compares the time fed since match start with the window's elapsed time.

**Next attempt (attempt 2):**

1. With the orchestrator's approval, make a detail-only change to the oracle: print the three hashes and each clause's boolean. The PASS condition stays as it is.
2. Run `--mode inspector` 10 times on HEAD and 10 times on an export of `1096b6a` to see whether the flake predates `802e1b0`. Fix whichever clause fails.
3. Oracle unchanged: 3 consecutive full passes, Classic 10/10, restart `--strict`.
4. File the loop margin as its own task: windowed `fed` and the per-frame box cost on SwiftShader. The oracle is the same check with at least 25% margin over 3 runs.

### Attempt 2 (re-analyst, 2026-11-12)

- **Oracle change (diagnostics only, orchestrator-approved, uncommitted):** `apps/game/e2e/inspector.ts`, the interpolation
  check's detail now also prints `alphaOk`, the first 16 hex digits of `withBlend`, `withoutBlend` and `blendBack`,
  `blendBackEqualsWith`, `blendFlag` and `withoutDiffers`. The pass condition is byte for byte the same. Reason: the old
  detail printed only the alphas, so a failure did not say which clause failed.
- **Runs** (inspector mode, `--mode inspector`; exported trees under `work/t-274/head-a2` (HEAD `4c42ca6`) and
  `work/t-274/1096b6a-a2`, both with `apps/game/node_modules` linked and the diagnostic copied in; logs
  `work/t-274/a2-head-N.log`, `a2-old-N.log`): HEAD 10/10 PASS, `1096b6a` 10/10 PASS. Every run printed the same hashes
  (HEAD: with `7089298b01b327f7`, without `e00c735126b22087`, back `7089298b01b327f7`; `1096b6a`: with `d5a90b2ddaa9a7fa`,
  without `80eaf9c2b08d9539`, back equal), alpha 0.5 / 0.5, flag false. Full default mode on the HEAD export 3/3 PASS
  (`work/t-274/a2full-head-N.log`).
- **Not reproduced.** In 23 clean runs the flake never appeared, so it neither predates `802e1b0` as measured here nor
  shows on HEAD. The earlier failures (attempt 1: `236de54`, `6a373eb`, LOD off, `full-1`; the validator's run 1) all ran on
  the live tree or on exports while other workers' jobs loaded the host. `HYPOTHESIS`: a load-dependent race in the check
  (`setControl` waits a fixed 700 ms for the deferred toggle; a slow SwiftShader frame under load could leave `withoutBlend`
  equal to `withBlend`, or `blendBack` captured before the toggle back applied). Unverified: no failing run was captured with
  the new detail. No port or check change was made beyond the diagnostics. Next: leave the diagnostic in; if the flake shows
  again its log names the failing clause.
- Not done: Classic 10/10 and the restart `--strict` were not re-run (no code changed).

### Validation (re-architect Opus, 2026-11-12, attempt 2)

**Verdict: FAIL, e2e 1/3. The interpolation flake reproduced twice, and the new diagnostic names the clause.** HEAD
`6e213e7`, `git archive` export `work/batch-1112-val/head/`, muted, under both locks, with nothing else in e2e. Logs:
`work/batch-1112-val/e2e-{1,2,3}.log`, `classic.log`, `completion*.log`.

- **Diff `85d6d1c`: PASS.** It only changes the detail string. The pass condition is byte for byte the same.
- **e2e.** Run 1 exit 1, run 2 exit 0, run 3 exit 1. Each failure is only `[dev] inspector: interpolation toggle …`. Determinism and restore were `ok` in all three runs, and the loop check passed every time (71 ticks, 2283 ms fed in 4038-4048 ms).
- **What failed.** In both failures: `alphaOk` true, `withBlend` `7089298b01b327f7`, `withoutBlend` `e00c735126b22087`, `withoutDiffers` true, and `blendBackEqualsWith` **false**, with `blendBack` = `21ef0ddcedfd5de6` **both times**. In the passing run `blendBack` equalled `withBlend`.
  - So the frame after re-enabling interpolation is a **third, deterministic** frame. It is neither the baseline nor the no-blend frame.
  - Attempt 2's `HYPOTHESIS`, that `blendBack` is captured before the toggle back applies, is refuted: that frame would equal `withoutBlend`.
  - The flake is bimodal: one of two exact outcomes, selected by timing (the host load average was 8-10 during run 1).
  - `HYPOTHESIS` for attempt 3: toggling interpolation off and on again changes some render state that a fixed wait does not reset. Candidates: the interpolation's previous-snapshot or alpha source is re-seeded on toggle, or a tick or time-driven renderer value (cloud scroll, sky, particles) advances during the two 700 ms `setControl` waits when one of them takes longer.
  - The discriminating step is to print `snapshot().alpha`, the tick and the renderer clock at each of the three captures, and to diff the `21ef…` frame against `7089…` to see which pixels move (the projectile or the sky).
- **Classic: 10/10** (row 1 0 LSB).
- **Completion line on the export:**
  - `lint`, `format`, `typecheck`: PASS.
  - `test`: 1104 game tests pass. The red was traced to the export, not to HEAD:
    - Tests that run `cargo run` inside a 5 s bun timeout (`@botzin/terrain` native digest, `@botzin/snapshot` native writer) time out while turbo compiles in parallel. `snapshot` alone passes 12/12. `terrain` passed in the second full run.
    - `loaded-world.test.ts` cannot get the match ready in a full `git archive` export, which has no prebuilt WASM. On the export that links the built packages it passes 1/1 (`completion-test6.log`).
  - My first two full `pnpm test` runs started that browser test without the e2e lock or mute (the root test task spawns it). They left no process behind. The later runs used both locks.
- **Next (attempt 3 of 3):** follow the `HYPOTHESIS` above. The oracle is unchanged.
- **Proposed task:** "Tests that spawn `cargo run` inside a bun test run under its 5 s default timeout" (terrain, snapshot). They should build once and run, or set an explicit timeout. They fail whenever turbo compiles in parallel.

### 2026-11-12 orchestrator: "under the locks" now reads "in the slice"

The heavy and e2e locks were removed (AGENTS.md "Jobs", owner, 2026-11-12); since T-281 the harness relaunches itself
into `botzin.slice`. The oracle's "3 runs in a row on HEAD under the locks" is met by 3 passing runs on one run-record key
(`tooling/run-record`). The bar is unchanged.

### Attempt 3 (re-analyst, 2026-11-12) - ORACLE NOT MET (no 3-in-a-row, no Classic, no restart run)

- **Cause found (evidence).** `capture` (`apps/game/src/renderer/match-engine.ts`) re-did only part of `draw`'s per-frame
  updates (place, frameCamera, terrain LOD, sceneObjects, environment, labels, plates). It skipped `effects.render`,
  `aid.update`, `statics.update(camera)`, the precipitation and strike updates, `worldEmitters.render` and
  `projectedShadows.update`. Those keep the state of whichever animation frame ran last (the clock is manual, but rAF still
  calls `draw`), so a capture depended on frame timing: which rAF drew between the toggles. Measured with a diagnostic
  (the check, plus 2 extra captures `a2`, `c`, and pixel diffs): a frame equals an identical-state frame (`a == a2`, 0 px)
  but after interpolation off then on, 74 pixels differ by 1 LSB, box x 562..637, y 370..446 (`work/t-274/pre/`,
  `d2a/`, `d2c/`, `d2d/`, `fix1/`). It is sporadic: pre-change 2 of 30 on/off cycles in shadow-on runs
  (`0,0,0,0,74,0` twice); that box is the "third frame" of the earlier validators' failures (`blendBack` != `withBlend`).
- **Refuted:** the projected-shadow bitmap alone. Adding only `projectedShadows.update` to `capture` left the box
  (`fix1/`, `d2b/`); with the projected shadows control off the box still appeared (74 px, 3 of 12 cycles), though I did not
  verify that the `enabled` row I toggled is the shadow one. So the exact object in the box is not identified.
- **Change.** `capture` now calls `draw(latest, false)` (new `present` parameter: stops before `pipeline.render`,
  plates, wind arrow and radar), so a capture runs every per-frame update at its fixed clock, then `readFrame` renders.
  Files: `apps/game/src/renderer/match-engine.ts` only. `apps/game/e2e/inspector.ts` is back to HEAD (diagnostics removed).
- **Rate after.** 3 runs x 20 cycles = 0 of 60 differing (`work/t-274/d2e/a3-d2-{1,2,3}.log`, `CYCLES` lines), against 2 of 30
  before. That is evidence, not a pass: the oracle itself was NOT run on the final code.
- **Not done / NOT MET.** No `bun run e2e/run.ts` 3-in-a-row on one key, no Classic 10/10, no restart `--strict` on the
  change. Risk: Classic and other look checks use `capture`; it now also runs effects, statics, drops, strikes, emitters,
  so their goldens could move (not checked). Diagnostic runs on the shared live tree were hit by other workers' reloads
  (several runs failed on page reload or `mapAsync` abort, unrelated). A `git archive` copy under `work/t-274/tree/` did
  not get the match ready (cause not found), so no isolated run exists.
- **Next.** Run Classic first (the capture change), then the default mode 3x on one key, restart `--strict`. Then
  the loop-margin task of the attempt 1 validator. Typecheck, eslint and prettier are clean for `match-engine.ts`.

### 2026-11-12 orchestrator: blocked at 3/3, escalate to re-architect

Attempt 3 found a likely cause and has a fix in the working tree (uncommitted, unvalidated): `capture` in
`match-engine.ts` now runs all of `draw`'s per-frame updates through `draw(latest, false)` (new `present` flag). Diagnostic
off/on cycles: 2/30 differing before, 0/60 after (`work/t-274/d2e/a3-d2-{1,2,3}.log`, not run records). The oracle
(default mode 3 in a row on one key, Classic 10/10, restart `--strict`) was not run on it; Classic is the main risk,
since captures now also update effects, statics, drops and emitters. A `git archive` copy under `work/t-274/tree/` never
reached match-ready (cause unknown). Next session: an Opus `re-architect` takes it from `blocked/`, runs the oracle on a
clean copy, and either lands the fix or finds what attempt 3 missed. T-112 and T-284's wiring wait on it.

### 2026-11-14 orchestrator: attempt 3's change committed without a validator

Attempt 3's `match-engine.ts` change (`capture` runs every per-frame update of `draw`) landed as `8146bfc` on 2026-11-14
with no Validation entry and its oracle still not met (no 3-in-a-row on one key, no Classic, no restart `--strict`). The
task stays blocked; the re-architect escalation is started this session and judges the committed change against the oracle.
