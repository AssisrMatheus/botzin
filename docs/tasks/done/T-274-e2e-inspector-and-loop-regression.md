# T-274: The e2e inspector and real-time-loop checks pass again

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** (narrowed 2026-11-14 by the orchestrator on the re-architect's proposal; the earlier oracle is kept in the
  Attempt log) PASS when, on the real GPU (`nvidia/ampere` in each record), the four checks `inspector: the frame reads
back deterministically`, `inspector: restoring those controls`, `inspector: interpolation toggle` and `match: real time
drives the fixed 32 ms loop` are `ok` in 3 default-mode `e2e/run.ts` runs on one run-record key, on a quiet tree;
  and Classic row 1 is 0 LSB on the real GPU (SwiftShader clauses removed 2026-11-14, owner: real GPU only). Other checks that fail in those runs belong to T-278 (loop margin), T-303 (restart `--strict`, row 9),
  T-313 (labels), T-314 (allocation) and T-315 (GPU memory errors).
- **Attempts:** 3/3 (escalation by re-architect, 2026-11-14)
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

### Escalation (re-architect Opus, 2026-11-14) - in progress

- **Records left by the killed escalation agent (HEAD `dab75b0`, each on its own key, so none is 3-in-a-row):** real GPU
  `t274-e2e-{1,2,3}` all FAIL, but on checks outside this task (label placement and HUD Labels button, VRAM
  `VK_ERROR_OUT_OF_DEVICE_MEMORY` / device lost, allocation 15-17 MB/s at real-GPU frame rates, bots=2), none on the
  inspector checks; SwiftShader `t274-e2e-swiftshader-1` FAIL (loop 2033 ms fed in 4102 ms, threshold 2051; and the
  interpolation toggle with `blendBack` a third frame `40b2c416…`, so `8146bfc` did not remove the flake),
  `t274-e2e-swiftshader-2` PASS, `-3` killed (invalid); Classic `--swiftshader` 10/10; restart `--strict` 1/1 PASS. Its
  diagnostic (`work/t-274/arch/diag-1.log`, 30 off/on cycles with 700 ms waits, inspector mode alone) showed 0 of 30
  differing: the flake needs load, that is fewer animation frames between the toggles and the captures.
- **Code reading (`HYPOTHESIS`, being tested):** the projected-shadow bitmaps keep history. `projected-shadow-view.ts:516-525`
  redraws a slot's bitmap only on a property change or when `now - slot.lastBitmap > frameExpiration` (25 or 100 ms,
  `projected-shadow.ts:36-58`, `Shadow::prepare`). With `clock=manual`, an animation frame passes `now = fedMs`
  (`water-clock.ts`), which after the inspector's fire loop (`inspector.ts:313`, up to 600 x 32 ms) is past 1000, while a
  capture passes `now = 1000`: a capture never redraws (negative delta) and shows the bitmap the last animation frame drew.
  The bitmap's light basis depends on the camera distance (`DEFAULT_DISTANCE_DETAILS` skew, `projected-shadow.ts:28-33`), and
  the camera moves with the interpolation toggle. With interpolation off, a frame redraws the bitmap at the off camera; if no
  frame runs between "on" and the capture (a loaded SwiftShader frame takes longer than `setControl`'s 700 ms), the capture
  shows the off bitmap under the on uniforms: the third frame (`21ef…`, `40b2…`). This also explains why `8146bfc` did not
  help: its `projectedShadows.update(camera, 1000)` in the capture cannot expire a bitmap drawn at `now > 1000`.
- **Diagnostic (temporary `T274-DIAG` in `inspector.ts`):** 12 cycles of toggle-and-capture inside one page task (no
  animation frame between a toggle and its capture), then the same capture after 900 ms of frames;
  `work/t-274/arch/diag-norace.log`.
- **Reproducer result** (`work/t-274/arch/diag-norace.log`, record `work/runs/dab75b0-4fb41a019cac23c5/t274-diag-norace.*`,
  SwiftShader): 12 of 12 cycles, toggle off then on with captures in the same page task, the capture after "on" differs from
  the baseline by 74 px, 1 LSB, box x 562..637, y 370..446 (the exact box of attempt 3 and the third frame); two captures in a
  row are equal (0 px) and a capture after 900 ms of animation frames is equal again (0 px). So the flake is deterministic
  given the frame timing: the state the capture sees converges only through later animation frames. Frames did run in the
  fast window (12), so "no frame at all" is not the condition; next run alternates the projected shadows off and on and
  logs their per-slot state (`diag-shadows.log`).
- **Projected shadows refuted again** (`work/t-274/arch/diag-shadows.log`): `fedMs` is 7440 at the check (so the shadow
  clocks do go backwards at a capture, as read above), but with `shadowLevers.setEnabled(false)` the same 74 px box appears,
  and each shadow slot's prepared state is equal at the baseline and at the "third" capture. The expiry mismatch is real
  but is not this flake. Next: count the animation frames the frame needs to converge, in three orders (no frame while off,
  two frames while off, two frames after on), and save the two frames (`diag-a.png`, `diag-c.png`).
- **New `HYPOTHESIS` (three r186 source):** a skinned mesh's bone matrices are recomputed once per node frame:
  `nodes/accessors/Skinning.js:240-262` skips `skeleton.update()` when `_skeletonsUpdated.get(skeleton) === frameId`, and
  `frameId` advances only in the renderer's animation loop (`renderers/common/Animation.js:83`, `NodeFrame.update`) or in
  `compileAsync` (`Renderer.js:949`). `capture` renders outside the loop, so it reuses the bone matrices of the last animation
  frame. With interpolation off a frame skins the bots at alpha 1 (`place`, `animator.sync(..., alpha)`); toggled back on,
  a capture before the next frame draws the on-state scene with the off-state bones: a bot-sized 1 LSB box. Any later frame
  re-skins them, so the capture converges. `8146bfc` cannot fix this (it changes what `capture` updates on the CPU, not the
  node frame). The bots are `SkinnedMesh` (`match-model.ts:94`).
- **Confirmed** (`work/t-274/arch/diag-converge.log`, frames `diag-a.png`, `diag-c.png`, `diag-a-box.png`): the 74 px box is
  the near bot's helmet (a `SkinnedMesh`), and the capture converges after exactly one animation frame (`[74,0,0,0,0,0,0]`)
  whether frames ran while interpolation was off or not. (That run then broke on a page reload: my edit of
  `match-engine.ts` below reached its Vite dev server; the two cycles before it are valid.)
- **Fix (`match-engine.ts`, uncommitted):** `capture` no longer renders from outside the loop. It queues a request; the next
  animation frame (`frame`) renders it in place of that frame's present: `clockSeconds` = the capture's seconds,
  `draw(latest, false)`, `readFrame()`. A capture is then a node frame of its own, so three re-skins the bots for it.
  `dispose` resolves pending captures with `undefined`. No oracle, golden or tolerance changed.
- **Fix verified on the flake** (`work/t-274/arch/diag-fix3.log`): the three orders give `[0,0,0,0,0,0,0]` (before: 74 px
  then 0). **But the in-loop capture can stall:** runs `diag-fix`, `diag-fix2` had a capture resolve `undefined` (the
  pending request settled by `dispose`) and `diag-fix3` timed out in CDP at the diagnostic's fourth cycle. The capture now
  rejects if the draw throws (`reject` in the request), and the diagnostic prints its step after 20 s
  (`diag-fix4.log`). Under investigation.
- **In-loop capture dropped.** `diag-fix4.log`: a capture queued for the loop stalled at the sixth capture in a row (50
  frames counted, then no answer; the harness retried the page). Rather than chase the loop's scheduling, `capture` stays
  synchronous as before and starts its own node frame: `startNodeFrame()` calls the renderer's `_nodes.nodeFrame.update()`
  (three r186 private field, read with `Reflect.get` like the backend's `device`; a missing field throws), exactly what
  `Animation.js:83` does each animation frame. Then `draw(latest, false)` and `readFrame()` as in `8146bfc`. The port uses no
  TSL `time`/`deltaTime` node (grep), so the node frame's timer fields change nothing drawn. Run: `diag-nodeframe.log`.
- **Node-frame fix verified** (`work/t-274/arch/diag-nodeframe.log`, SwiftShader): 6 of 6 cycles in all three orders
  `[0,0,0,0,0,0,0]`; the inspector group's own checks pass (determinism, restore, interpolation toggle with
  `blendBack == withBlend`). `T274-DIAG` removed; `apps/game/e2e/inspector.ts` equals HEAD. Oracle runs on the real GPU
  (orchestrator, 2026-11-14; T-311's `WaylandWpColorManagerV1` change is in `browser.ts`): `t274-e2e-real-{1,2,3}`,
  `t274-classic-real`, `t274-restart-strict-real`.
- **Classic, real GPU, first run** (`work/t-274/arch/classic-real.out`, record `t274-classic-real`, `nvidia/ampere`): 4/10.
  Rows 2, 7, 9 and 10 are harness errors (`agent-browser open: Resource temporarily unavailable (os error 11)`, and row 9's
  restart did not settle): the host ran my e2e and Classic side by side with other agents' browsers. Row 4 is out of band
  (T-307's). **Row 1 FAILs: shot max 247 LSB, tick0 max 99 LSB, about half the pixels at 1 LSB**
  (`work/t-091/diff-classic-golden-rtx3070-*-classic-now-*.json`) against the goldens blessed at `1a7969f` (T-282 note,
  0 LSB then). Not yet known whether this tree's capture change, T-311's browser flags or another commit since `1a7969f`
  moved it; an A/B on the real GPU (row 1 with and without the `match-engine.ts` diff) is the next step, after the e2e runs.
- **e2e real GPU run 1** (record `work/runs/707daf5-64fc65b18b6f0bf4/t274-e2e-real-1.*`, `nvidia/ampere`): exit 1, but every
  T-274 check is `ok`: loop 129 ticks / 4159 ms fed in 4067 ms; inspector determinism, restore (all `backEqual`), and the
  interpolation toggle (`blendBack == withBlend`). The FAILs are the same as on `dab75b0` before this change: label placement
  and the HUD Labels button (label heights 0), `VK_ERROR_OUT_OF_DEVICE_MEMORY`, allocation about 17 MB/s at real-GPU frame
  rates, bots=2 `createBuffer` errors. None touches `capture`.
- **Restart `--strict`, real GPU** (`work/t-274/arch/restart-real.out`, record key `707daf5-72e98b247f1886b0`,
  `nvidia/ampere`): 0/1, a one-time step between the first start and restarts 1-3 (attributes 169 | 186 | 186 | 186,
  geometries 102 | 109, programs 80 | 81). That is T-303's first-start family (open), and the restart check never calls
  `capture` (only `readback.ts`, `inspector.ts` and `presets.ts` do), so it is not this change's. SwiftShader restart
  `--strict` passed on `dab75b0` with `8146bfc` in.
- **Row 1's FAIL above is a harness error, not a pixel change.** Its `save` of `classic-now-*` failed under the same
  agent-browser overload, so `compare` read the stale `work/t-091/classic-now-*.rgba` of 14:37 (the killed agent's
  SwiftShader run) against the RTX golden: 3,155 pixels over 8 levels, exactly T-282's measured RTX-vs-SwiftShader
  difference (`row1-real-diff-*.png`). Classic real GPU rerun alone after the e2e runs. e2e real run 2
  (`707daf5-d8f19ac38a2ded3b`): T-274 checks all `ok`, same out-of-scope FAILs. Every run so far got its own key: other
  agents' uncommitted edits change the diff hash, so "3 in a row on one key" needs a quiet tree.
- **e2e real GPU run 3** (`707daf5-e28b896bbc5e899e`): T-274 checks all `ok` (loop 129 ticks / 4150 ms in 4037 ms); same
  out-of-scope FAILs (labels, allocation). So on the real GPU the four checks this task names pass 3 of 3, on three keys.
- **Classic real GPU, alone** (`work/t-274/arch/classic-real-2.out`, record key `707daf5-0d5db2ff1cc9e159`,
  `nvidia/ampere`): **9/10**. Row 1 is 0 LSB on shot and tick0 against the RTX goldens, so the node-frame capture moves no
  pixel of the readback. Rows 4 and 7 pass now that T-311's flags are in `browser.ts`. Row 9 FAILs on T-303's first-start
  step (attributes 183 | 186 | 186 | 183). SwiftShader second opinion: Classic `--swiftshader` 10/10 on `dab75b0` (with
  `8146bfc`); the node-frame change itself was checked there by the inspector group (`diag-nodeframe.log`, PASS).

**Escalation verdict (re-architect, 2026-11-14).**

- **Root cause of the interpolation flake:** three r186 re-skins a `SkinnedMesh` once per node frame (`Skinning.js:240-262`),
  and only the animation loop advances the node frame (`Animation.js:83`). `capture` renders outside the loop, so it reused
  the bone matrices of the last animation frame: after interpolation off then on, a capture taken before the next frame
  showed the helmet of the near bot posed at alpha 1 (74 px, 1 LSB). Load decides whether a frame runs in between, hence
  the flake. Reproduced 12 of 12 and 24 of 24, fixed 6 of 6 in all three orders.
- **Fix (uncommitted, `apps/game/src/renderer/match-engine.ts` only):** `capture` calls `startNodeFrame()` (the renderer's
  `_nodes.nodeFrame.update()`, as the loop does) before `draw(latest, false)` and `readFrame()`. No oracle, golden or
  tolerance was changed; the diagnostic is removed and `inspector.ts` equals HEAD.
- **`8146bfc` is correct port behaviour but did not fix the flake.** A read-back is a debug seam, not a game rule; running
  every per-frame update of `draw` for it is what any frame the loop draws gets, and it changes no simulation value
  (presentation only). The flake survived it (`t274-e2e-swiftshader-1` on `dab75b0`). On under-fluid captures: T-309
  measured HEAD with `8146bfc` reverted pixel-identical on world_3 (`docs/tasks/done/T-309-underwater-capture-regression.md`),
  so it does not change what an underwater capture shows. Residual history in captures, not hit by any check today: the
  projected-shadow bitmap expiry compares a capture's `now` (its water clock, 1000 ms) with frames' `now` (`fedMs`, 7440 ms
  in the inspector), so a capture never redraws a bitmap (`projected-shadow-view.ts:516-525`), and precipitation advances by
  `max(0, seconds - lastSeconds)` (`precipitation.ts:427`). Both give the same pixels for the same history, but not for any
  history. Proposed task below.
- **Oracle as written cannot pass, for reasons outside this task**, so the task should not close on "default mode 3 in a
  row": on the real GPU every default run FAILs on label placement and the HUD Labels button (label heights 0), the
  allocation check (about 17 MB/s at real-GPU frame rates against 2.2), and VRAM or `createBuffer` errors in bots=2;
  restart `--strict` and Classic row 9 FAIL on T-303; and the run-record key changes with every other agent's uncommitted
  edit, so 3 runs on one key need a quiet tree.

**New approach (move back to `open/`):**

1. Oracle, narrowed to what this task owns: on the real GPU (`nvidia/ampere` in each record), the four named checks
   (`inspector: the frame reads back deterministically`, `inspector: restoring those controls`, `inspector: interpolation
toggle`, `match: real time drives the fixed 32 ms loop`) are `ok` in 3 default-mode runs on one run-record key, taken on
   a tree quiet enough to hold one key; plus `bun run e2e/run.ts --mode inspector --swiftshader` 3/3 as the second opinion;
   Classic row 1 0 LSB on both adapters. Already met on three separate keys (`707daf5-64fc…`, `-d8f1…`, `-e28b…`).
2. The loop margin stays T-278. Restart `--strict` and Classic row 9 stay T-303.
3. File (orchestrator): (a) the real-GPU label failures (`label follows the object at DPR 1/2`, `HUD Labels button`,
   `terrain frame still shows label`: label heights 0, the object 250 px from where the check expects it); (b) the
   allocation check at real-GPU frame rates (16.8-17 MB/s, 2,400 frames per window); (c) `VK_ERROR_OUT_OF_DEVICE_MEMORY` and
   `createBuffer ... too large` in bots=2 under parallel jobs; (d) captures independent of frame history: the
   projected-shadow expiry and precipitation steps above, oracle the T-274 off/on reproducer with a shadow caster in view
   and precipitation on.

- Stop-hook check: `loaded-world.test.ts` failed once while three browser jobs ran at once; alone it passes 1/1
  (`work/t-274/arch/loaded-world.out`). It does not call `capture`.

### 2026-11-14 orchestrator: back to open with the narrowed oracle

Earlier oracle (for the record): the whole default-mode e2e 3 in a row, Classic 10/10 and restart `--strict`. The
escalation found the cause (bone matrices reused outside a node frame) and fixed it in `match-engine.ts` (uncommitted).
The parts of the old oracle it does not own are now T-278, T-303, T-313, T-314 and T-315; T-316 covers the other
history dependences. Next: validator.

### 2026-11-14 orchestrator: SwiftShader clauses removed

Owner: no SwiftShader runs; the oracle is the real GPU (AGENTS.md "GPU"). SwiftShader only if the real-GPU route fails.

### Validation (2026-11-14, Opus re-architect) - PASS

- **Citations.** three r186 in `apps/game/node_modules/three/src`: `renderers/common/Animation.js:83` (`nodes.nodeFrame.update()`
  each animation frame), `nodes/accessors/Skinning.js:240-262` (`skeleton.update()` only when `_skeletonsUpdated` differs from
  `frameId`), `nodes/core/NodeFrame.js` `update()` (frameId++, timers). They say what the escalation claims. **Public way:** none
  that does the same job. `renderer.compileAsync` also calls `nodeFrame.update()` (`Renderer.js:949`) but compiles pipelines,
  is async and would be a side-effect hack; `skeleton.update()` is public but fixes only skinning, not other frame-keyed node
  updates; `renderer.info` and `render`/`compute` never advance `frameId`. Reading `_nodes` with `Reflect.get`, throwing when it
  is missing, follows the file's existing `Reflect.get(renderer.backend, 'device')` and names r186: acceptable.
- **Debug-only.** `startNodeFrame` is called only from `match.capture`; `match` reaches the page only under
  `DEBUG_BUILD && ?debug` (`shell/Game.tsx:163`). The live loop is untouched. The extra `frameId` re-runs only idempotent
  `onFrameUpdate` lever uniforms (`features/bloom.ts:35-41`, `features/tone-grade.ts:156-171`); no TSL `time`/`deltaTime` node
  in the port. `8146bfc` (capture runs `draw(latest, false)`) changes no simulation value.
- **Oracle (real GPU, HEAD `36207f6` + the uncommitted `match-engine.ts`).** One key `36207f6-c5cf9e088bdd34ea`:
  `t274-val-e2e-real-{1,2,3}` (exit 1 each, every session `nvidia/ampere`). In all three the four named checks are `ok`: loop
  129/128/128 ticks from 4146/4108/4104 ms fed in about 4040 ms; determinism hash `8d93e514…` each run; restore `backEqual`
  everywhere; interpolation `blendBack == withBlend` (`906ec94d…`). The FAILs in each run are only label placement / HUD Labels
  button (label heights 0; T-313) and allocation 16.7-17.0 MB/s (T-314), so the narrowing is borne out; no VRAM error this time
  (T-315). Restart `--strict` and row 9 on the real GPU fail on counters that `capture` never touches (records
  `707daf5-72e98b247f1886b0`, `707daf5-0d5db2ff1cc9e159`; T-303). Classic row 1 real GPU: `36207f6-48b648e82d2f5bec/t274-val-classic-r1-real`,
  `Classic summary: 1/1 rows PASS`, shot and tick0 0 LSB against `classic-golden-rtx3070-*`. (Before the owner's
  real-GPU-only ruling, SwiftShader inspector 2/2 PASS and row 1 0 LSB, `36207f6-042a7cc6691e5a11`, `36207f6-19afe4eeafbfce71`; the
  third inspector run was stopped on that ruling, not a result.)
- **Frames.** `work/t-274/val/classic-now-shot-real.png` (row 1 shot, real GPU): bot, lens flare, label and plate drawn
  normally; diff JSON 0 pixels differing.
- **Diff.** None against invariants or owner rules. The oracle, goldens and `e2e/inspector.ts` are unchanged (`git status`).
- **Verdict.** PASS. The `match-engine.ts` change is still uncommitted: commit it as is (any edit invalidates this record).

### 2026-11-14 orchestrator: closed

Validation PASS on the narrowed oracle (real GPU, `work/runs/36207f6-c5cf9e088bdd34ea/t274-val-e2e-real-{1,2,3}`, row 1 `36207f6-48b648e82d2f5bec`). The fix in `match-engine.ts` is committed with this move.
