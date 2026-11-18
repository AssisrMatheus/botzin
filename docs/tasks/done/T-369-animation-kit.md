# T-369: Animation kit: shared shape data, pose state, sampler with transitions and blends

- **Goal:** G1
- **Agent:** re-architect (escalation after 3 attempts); validator: re-architect
- **Oracle:** the fixed mutation oracle (orchestrator, 2026-11-17, from Validation 3): the 139 mutants of `work/t369-validate2/scripts/mutants.json` and `work/t369-close/mutants-v3.json` (Validation 3's list with V65 retired and its inverse V65i added, after the V65 fix below) run by `work/t369-validate3/scripts/mutate.py`, every survivor on `work/t369-validate3/equivalence.md`'s equivalent list (no new mutants drawn by later validators); and `bun test apps/game/src/render-kit/animation/` PASS: the sampler matches `AnimationMixer` matrices for every clip of `player.glb` and `weapon.glb`, transitions and additive blends included; the Classic suite and `test:e2e` match mode PASS; the allocation gate shows zero per-frame allocation with four bots
- **Attempts:** 3/3, then escalation (Validation 4 PASS)
- **Depends on:** T-368
- **Parent:** T-360

## Objective

Animation runs on the shared per-shape data and allocation-free sampler, and the three.js mixers in `bot-animator.ts` are gone.

## Done when

- [x] Per-shape animation data built once per shape (`rig-data.ts`, on the shape template); the move into the GPU content cache is T-390 (deferred, Validation 1)
- [x] Per-instance pose state and the pure mechanics (`createPoseState`, `setBodySequence`, `transitionBodySequence`, `setBodyStateCells`, `setBlendThreads`, `samplePose`; animation.md "Mechanics")
- [x] The sequence choice moved to the match driver: deferred to T-383 (`scenes/match/driver.ts` does not exist before T-382)
- [x] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`animation.md`](../../specs/game/engine/animation.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `apps/game/src/render-kit/animation/`, `apps/game/src/renderer/{clip-sampler,bot-animator,body-animation,thread-pose}.ts`.
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

- **Allocation investigation (T-360, 2026-11-17, [`work/t-360/alloc/report.md`](../../../work/t-360/alloc/report.md)):** D4: the accepted entry `src/renderer/thread-pose.ts transitionBodyAt` in `apps/game/e2e/allocation-sites.ts` is keyed by path; moving the file must update it in the same commit.

## Questions

## Attempt log

### Attempt 1: 2026-11-17, main loop (in progress)

- **Step 1, moves (done):** `renderer/{clip-sampler,body-animation,thread-pose,rig-data}.ts` and their tests to
  `render-kit/animation/` (file-layout.md moves table; `rig-data.ts` is the shared per-shape extraction), imports
  rewritten by `work/t-360/t368-move.py animation` (10 files); `e2e/allocation-sites.ts`'s accepted
  `thread-pose.ts transitionBodyAt` key follows the move (D4 of `work/t-360/alloc/report.md`); `animation.md` and an
  `effect-clips.ts` comment name the new paths. `tsc` clean, ESLint clean, `bun test src/render-kit/animation
src/renderer/bot-animator src/renderer/image-animation src/audio/footsteps src/effects` 228 pass.
- **Left for this attempt:** 2. the composer (`thread-pose.ts` `createComposer`, a closure per instance) becomes
  per-instance pose state plus plain functions over the shared per-shape data (`setThreadSequence`,
  `setThreadPosition`, `advanceThreads`, `samplePose`; animation.md "Mechanics"), parity held by `thread-pose.test.ts`; 3. the clip sampler learns transitions and additive blends so `bot-animator.ts`'s weapon mixer fallback goes, with
  the oracle's sampler-against-`AnimationMixer` test over every clip of `player.glb` and `weapon.glb`; the sequence
  choice moves out of `bot-animator.ts` toward the match driver (T-370 owns `scenes/match/driver.ts`); 4. spec Covers;
  the narrow oracle (unit tests and the allocation group with four bots); the full suites wait for the batch run.
- **Step 2, pose state (done):** `thread-pose.ts` `createComposer` (a closure object per instance) became
  `createPoseState(rig)` (per-instance typed arrays, the shape's shared `RigData` by reference) and plain functions
  `setBodySequence`, `transitionBodySequence`, `setBodyStateCells`, `setBlendThreads`, `samplePose`; the arithmetic is
  moved verbatim. `bot-animator.ts` calls them over its `bodyPose`. Parity: `thread-pose.test.ts` (913 lines, through
  `createBotAnimator`) and the related suites unchanged, 228 pass.
- **Step 3, no mixer (done):** a probe of every converted `weapon.glb` and `player.glb` (`apps/game/work/t369-probe-clips.ts`)
  found 3 of 452 clips the clip player refused, all step-keyed (`InterpolateDiscrete`: the guided missile's `fire`,
  `deactivate`, `reload`). The clip player now plays step tracks as `DiscreteInterpolant` does; 0 of 452 refused. The
  weapon's mixer fallback in `bot-animator.ts` is gone (a clip the player cannot play leaves the image thread at rest
  and is logged once), and the bot and weapon templates make no `AnimationMixer`. Tests: a synthetic step clip against
  the mixer, and every clip of every converted weapon and player shape against the mixer (`clip-sampler.test.ts`).
  **Test changed:** `refuses a clip with another interpolation` used a step track as its example; step keys are now
  played, so it uses `InterpolateSmooth` (the rule it pins is unchanged).
- **Spec:** `animation.md` "Mechanics" rewritten to the functions as built (no `advanceThreads`: the action thread's
  position comes from the sim, or real time computed by the driver), the clip player's step keys, the status line and
  `## Covers`. doc-links PASS.
- **Gate change:** `e2e/allocation.ts` takes an optional `--bots <n>` (adds `&bots=n` to both clocks' match; absent,
  unchanged) so the oracle's four-bot measurement can run (`--bots 2`: two players of two). Named for the validator:
  it is a measurement knob, not a change to what the gate counts.
- **Deferred to T-370, with reasons:** the per-shape data lives on the shape template (built once per shape, shared by
  every instance); moving templates into the engine's GPU content cache comes with the match scene. The sequence
  choice stays in `renderer/bot-animator.ts` until `scenes/match/driver.ts` exists.
- **Allocation, four bots (`--bots 2`):** `work/runs/5d9cb67-97a1aa13f8724752/t369-alloc-4bots.result`: no failing
  site in `render-kit/animation/` or `renderer/bot-animator.ts` on either clock (the app-wide sites are other tasks';
  read as T-368's owner-agreed clause). 4 shots in the real-clock window.
- **Attempt 1 complete (main loop), sent to validation.**

### Validation 1: 2026-11-17, re-architect (black box): FAIL

- PASS: parity (the composer's arithmetic is HEAD's text over `PoseState`; `thread-pose.test.ts` differs only in paths),
  230 tests, every converted clip through the clip player (39 shapes, >400 clips), no `AnimationMixer` in the animator
  or the bot and weapon templates, no closure per instance; the `--bots` knob and the test-example change judged
  reasonable; four-bot allocation with no failing site in this task's files
  (`work/runs/5d9cb67-55f6cc193d481800/t369-val-alloc-{1,2}.result`).
- FAIL: (1) `e2e/allocation-sites.ts` still accepted `transitionBodyAt`, renamed `transitionBodySequence`; (2) 9
  behaviour-changing mutants survive (`work/t369-validate/`): B08 the weapon image thread applied in real time
  (`bot-animator.ts:672`), B03, B04, B07 the dev-pose path (`:601-608`), B09 the root set when the sim does not drive it
  (`:294`), B02 the refused-clip warn-once (`:447`), T08 a blend thread's translation turned by the node's rotation
  (`thread-pose.ts:374-379`), B01 the arm-then-look blend order (`:203`); (3) the two deferrals were not in T-370.

### Attempt 2: 2026-11-17, main loop (orchestrator) and re-analyst (tests)

- (1) Fixed: the accepted key and its reason name `transitionBodySequence`. (3) Fixed: T-370's Done when gains the
  per-shape data in the GPU content cache and the sequence choice in `scenes/match/driver.ts`.
- (2) The tests for the 9 survivors were delegated (see the re-analyst's entry below).

### Attempt 2, tests: 2026-11-17, codex re-analyst

- Added synthetic animator tests for real-time and pinned image playback, pinned root and transition clearing, unscripted root selection, blend order and warn-once; added a pose-state test for rotated blend translation. A small optional warning callback in `createBotAnimator` captures the otherwise private, filtered logger.
- All eight assigned mutants B01, B02, B03, B04, B07, B08, B09 and T08 killed; fresh snapshots and results in `work/t369-a2/`. The full list also has pre-existing survivors T04, T05, T10, T11, T13, T17, T20, T24, T25 and T28, outside the assigned targets.
- Renderer and animation check: 486 pass, one failure in `loaded-world.test.ts` because `agent-browser` is not on PATH; no browser suite was run. TypeScript and ESLint checks passed. See `work/t369-a2/` and `work/runs/` for records.

### Validation 2: 2026-11-17, re-architect (black box): FAIL

- PASS: Validation 1's three points fixed (the allocation key, B01-B09 and T08 killed, T-370's deferrals); the `warn`
  parameter is a test seam with no behaviour change; review bar; 235 unit tests
  (`work/runs/5d9cb67-1617119b37a1e25e/t369-val2-unit.result`); allocation unchanged since Validation 1's records.
- FAIL: a fresh pass of 90 mutants (`work/t369-validate2/`) leaves 17 behaviour-changing survivors, each shown by a
  scenario that fails under it (`work/t369-validate2/probe/`, `probe-results.txt`): kit T20 (a null sim sequence
  mid-transition must cut), N33 (blend translation z); `bot-animator.ts` N03, N08, N28, N10, N11, N13, N14, N16, N19,
  N20, N25, N26; dev pose N22, N29, N30. 18 others judged equivalent, with reasons.

### Attempt 3: 2026-11-17, main loop (orchestrator)

- Validation 2's scenario probes (`work/t369-validate2/probe/`) adopted as the animator's tests by
  `work/t-360/t369-adopt-probes.py`: `apps/game/src/renderer/bot-animator.transitions.test.ts` and
  `bot-animator.scenarios.test.ts`, each headed with the animation.md sections they pin (52 tests). No source change.
- Proof: the same 90 mutants (`work/t369-validate2/mutants.json`) run against the real tree by
  `work/t369-a3/scripts/mutate.py`, every file restored byte for byte (sha256 in `work/t369-a3/restore-check.txt`,
  matching the tree after the run): 72 killed, including all 17 behaviour-changing survivors of Validation 2 (T20,
  N33, N03, N08, N28, N10, N11, N13, N14, N16, N19, N20, N25, N26, N22, N29, N30). The 18 survivors
  (`work/t369-a3/mutation-results.txt`) are exactly the list Validation 2 judged equivalent.
- Narrow checks only (owner rule 2026-11-17: the full Classic and test:e2e run at the batch boundary).
- **Attempt 3 complete, sent to validation.**

### Validation 3: 2026-11-17, re-architect (black box): FAIL

- **Sources unchanged since Validation 2:** the five T-369 sources hash to `work/t369-validate2/orig.sha256`
  (`work/t369-validate3/orig.sha256`); only test files were added.
- **PASS, Validation 2's 17:** the same 90 mutants run again on the real tree (`work/t369-validate3/mutation-v2set.txt`,
  every file restored and sha256-checked, `mutation-v2set.restore-check.txt`): 72 killed, all 17 by the adopted tests,
  which pin rules a match shows (a cut on a null sequence, a restart, real-time and cyclic roots, the image clip's
  timeout scale, restart and weapon switch, the old thread one tick on, the dev pose). The 18 survivors are the same 18. **Equivalent** in a match, each checked against the code and its callers (`work/t369-validate3/equivalence.md`).
- **FAIL, new survivors:** 49 more mutants on lines the 90 do not reach (`scripts/mutants-v3.json`,
  `mutation-v3-all.txt`): 33 killed, 16 survive. Five change what a match shows. Each fails a probe
  (`probe/val3.probe.test.ts`, `probe-results.txt`; unmutated it passes):
  - V13 `renderer/bot-animator.ts:455`: the old weapon stays mounted after a weapon switch (the N13/N14 test checks
    only the new weapon).
  - V33 `render-kit/animation/thread-pose.ts:370`: the sign of `tx` in the blend-translation turn. Both
    blend-translation tests rotate about one axis, so `tx` is 0. On converted data, bot05 `shotlauncherlook` over
    `shotlauncherroot` moves the upper body by up to 0.089 (`v33-match.txt`).
  - V52 `render-kit/animation/clip-sampler.ts:408`: a clip no longer resets the nodes it does not animate to rest. The
    guided missile's `Moving` state plays `Deactivate` (missile scale 0), then `Activate`, which animates rotation
    only (`guidedmissile.cs:262-299`), so the missile stays hidden. These step clips moved from the mixer to the clip
    player in this task.
  - V61 `render-kit/animation/body-animation.ts:52`: `shotlauncherroot` (16) is no longer a root action, so the
    launcher arm stops following the pitch.
  - V65 `body-animation.ts:50`: `isRootSequence(null)` is not pinned. Confirm the rule first: the cited
    `Player+0x8a8 == 0` does not obviously make the null action (511) a root action.
  - Dev pose only, not failing: V02, V05, V07, V12. Equivalent: V16, V36, V40, plus V20, V51, R01, R02 with the
    converted data (`data-checks.txt`).
- **Bar of the adopted tests:** each has `// spec:` citations, plain functions, no classes and no koota. ESLint passes.
  Prettier `--check` fails on `bot-animator.scenarios.test.ts`, `bot-animator.transitions.test.ts`,
  `clip-sampler.test.ts` and `thread-pose.ts:322`; they were formatted at HEAD, and lint-staged would fix them.
  - Process residue: a comment calls a test "scratch, work/ only" (`transitions.test.ts:125`), the headers cite
    git-ignored `work/t369-validate2/`, and the test names carry mutant ids.
  - Duplication: `transitions.test.ts` copies `bot-animator.test.ts`'s 118-line fixture for one test.
  - Noise: generated JSDoc such as "The `create` of this object."
  - Misplaced: the kit-math test N33 lives in the animator's file, not beside `thread-pose.ts`.
- **Rest of the oracle and Done when:** the deferrals are carried by T-370's Done when and its children T-383 and
  T-390. `animation.md` "Drivers decide what plays" still says `bot-animator.ts` "drives mixers"; that sentence is
  stale. Allocation reuses Validation 1's four-bot records (`work/runs/5d9cb67-55f6cc193d481800/t369-val-alloc-{1,2}`,
  real GPU); the only T-369 site in them is a one-off at `bot-animator.ts:313`. The full Classic and test:e2e runs wait
  for the batch boundary (owner rule).
- **Checks:**
  - `bun test src/render-kit/animation src/renderer`: 501 pass, 1 fail
    (`work/runs/100bd87-d2af00f1801df1f5/t369-val3-unit.result`). The failure is `loaded-world.test.ts`: there is no
    `agent-browser` on PATH. The test is committed and is not T-369's.
  - `tsc --noEmit -p .`: PASS (`work/runs/100bd87-54ac0282c7f5fab9/t369-val3-tsc.result`).
  - ESLint: clean on the 14 T-369 files (`work/t369-validate3/eslint.out`).
  - doc-links: `PASS doc-links check: 3365 citations in 741 files, 47 Covers entries, 0 broken`.
- **Verdict:** FAIL. The next attempt must:
  - kill V13, V33, V52, V61 and V65 (after confirming V65's rule) with tests that pin the rule. For V33, compare
    against `Vector3.applyQuaternion` with a general rotation.
  - pin the dev-pose paths V02, V05, V07, V12.
  - tidy the tests: format them, merge `transitions.test.ts` into `bot-animator.test.ts`, drop the work/ and
    mutant-id residue, move N33 beside `thread-pose.ts`.
  - fix the stale "drives mixers" sentence in `animation.md`.

  For closure, I propose a fixed mutation oracle: the 139 mutants in `work/t369-validate2/scripts/mutants.json` and
  `work/t369-validate3/scripts/mutants-v3.json`, run by `work/t369-validate3/scripts/mutate.py`. It passes when every
  survivor is in `work/t369-validate3/equivalence.md`'s equivalent list. A later validator then judges against that
  list and does not draw new mutants.

### Blocked: 2026-11-17, orchestrator

- Three attempts used; each validation drew new mutants (9, then 17, then 5 plus 4 dev-pose). All five open survivors
  are test gaps, not code defects. The oracle is fixed at the 139 mutants above so the escalation has a stable bar.
- Escalated to re-architect with Validation 3's list: V13, V33, V52, V61, V65 (rule confirmed first), the dev-pose
  paths V02, V05, V07, V12, the test tidy-up and the stale "drives mixers" sentence in `animation.md`.

### Escalation: 2026-11-17, re-architect

- **Approach.** No source change. The four behaviour-changing survivors and the four dev-pose paths get tests that pin the
  rule, each with a `// spec:` or source citation; the adopted tests are tidied; V65's rule is checked in the binary first.
- **Tests added (rule, not mutant):**
  - `render-kit/animation/thread-pose.test.ts` "a blend translation is turned by the node rotation": the old z test, the
    moved x test (was N33 in the animator's file) and a general-axis rotation compared with `Vector3.applyQuaternion`,
    added to a non-zero rest translation (kills V33).
  - `render-kit/animation/clip-sampler.test.ts` "a clip leaves the nodes it does not animate at rest": the guided
    missile's `Deactivate` (step keys, scale 0) then `Activate` (rotation only), `script:base/server/weapons/guidedmissile.cs:262-299`;
    and every ordered pair of the converted guided missile's clips poses as the second clip alone (skipped without
    `work/converted/`) (kills V52).
  - `render-kit/animation/body-animation.test.ts`: the root poses are exactly `root`, `shotrifleroot`, `shotbackpackroot`,
    `shotpistolroot`, `shotlauncherroot` over all 27 Bot01 sequences (kills V61).
  - `renderer/bot-animator.test.ts`: a weapon switch unmounts the old weapon (V13); the dev pose: a pinned non-root
    sequence swaps the look threads and the weapon root does not (V02), a pinned `moving` plays `Deactivate` (V05,
    `singlecannon.cs:291`), a pinned image sequence starts without a state change (V07), a pinned image position is a
    fraction of a 2 s clip (V12).
- **Tidy:** `bot-animator.transitions.test.ts` merged into `bot-animator.test.ts` (its one test, on the existing fixture;
  the fixture takes an options object and records mounted roots); `bot-animator.scenarios.test.ts` loses the work/
  header, the mutant ids in names and the generated JSDoc, and N33 moves beside `thread-pose.ts`. All five touched test
  files pass `prettier --check` and ESLint. `animation.md` "Drivers decide what plays": the stale "drives mixers"
  sentence now says the animator drives the kit's pose state and clip player.
- **V65, the rule checked in the original: the port's rule does NOT match.** Static disassembly (`objdump` of the copy
  `work/unpacked/botzin.patch.exe`, sha256 `18a1eb2e…3e46b`; REA's Ghidra provider refused Ghidra 12.2, so no REA
  evidence id) of `updateLookAnimation` (`bin:0x4a4180`, saved as `work/t369-esc/v65-updateLookAnimation.txt`):
  `bin:0x4a41d8 cmp dword [esi+0x8a8], 0` / `bin:0x4a41e2 jne 0x4a4203`. Only action 0 takes the first branch (arm
  thread `+0x8c0` gets `tp`, `look` `+0x8c4` gets 0.5 from `bin:0x71c89c`, read `0x3f000000`). Any other action, the null
  action 511 (`0x1ff`) included, takes `0x4a4203` (look gets `tp`, arm gets 0.5). The four callers (`bin:0x4a9ab4`,
  `0x4a9b80`, `0x4b0458`, `0x4b065b`, through the thunk `0x40989f`) do not test `+0x8a8` in the 30 instructions before
  the call (a wider guard is not ruled out), so as far as read, the null action reaches the non-root branch. The snapshot's `bodySequence` is `null` only for action 511 (`packages/sim/src/action.rs`
  `body_view`; `ActionPlayback::default` starts at 511). So `isRootSequence(null)` must be `false`, and
  `body-animation.ts:50` (`index === null ||`) is a port defect: it swaps the two look threads before the sim's first
  action pick. The V65 mutant is the original's rule. Per the brief, the source is not changed and no test pins the
  current value.
- **Proof (fixed oracle), `work/t369-esc/`:** a fresh snapshot (`orig/`, sha256 in `orig.sha256`, equal to Validation
  3's), the copied `scripts/mutate.py`, `mutants.json` and `mutants-v3.json` (sha256 equal to the originals), test
  hashes in `tests.sha256`. `mutation-v2set.txt`: 72 killed, 18 survived (T04 T05 T10 T11 T13 T17 T24 T25 T28 N02 N04 N09
  N12 N15 N24 N27 N37 N38, all on `equivalence.md`). `mutation-v3.txt`: 41 killed (V39 by the 180 s hang, as in
  Validation 3), 8 survived: V16 V20 V36 V40 V51 R01 R02 (on the list) and **V65 (not on the list, see above)**. Total:
  113 killed, 26 survived, 25 of them equivalent. Every file was restored byte for byte after each mutant and the tree
  matches `orig.sha256` after the run (`mutation-*.restore-check.txt`). V13, V33, V52, V61, V02, V05, V07 and V12 are
  killed by the tests above.
- **Checks:** `bun test src/render-kit/animation src/renderer`: 510 pass, 1 fail, `loaded-world.test.ts` (no
  `agent-browser` on PATH, not T-369's; `work/runs/100bd87-57479aca15a2bf3e/t369-esc-unit.result`). `tsc --noEmit -p .`
  PASS (`…/t369-esc-tsc.result`). doc-links `PASS doc-links check: 3374 citations in 740 files, 47 Covers entries, 0
broken` (`…/t369-esc-doclinks.result`). ESLint and Prettier clean (`work/t369-esc/eslint.out`, `prettier.out`).
- **Blocked on V65, a decision for the orchestrator:** a one-line source fix (`isRootSequence` drops `index === null ||`,
  so `null` is not a root action, citing `bin:0x4a41d8`) with a test `isRootSequence(null) === false`. Under the fix,
  V65's `find` text no longer exists and `mutate.py` would stop at its validity check, so the fixed oracle has to change
  with it: retire V65 and, for example, add the inverse mutant (put `index === null ||` back), which that test must
  kill. That is an oracle change made by the orchestrator with a validator's agreement, not by this escalation.

### Escalation follow-up: 2026-11-17, orchestrator (V65 fix)

- The escalation's V65 evidence checked: `updateLookAnimation` `bin:0x4a41d8 cmp dword [esi+0x8a8],0; jne 0x4a4203`
  (`work/t369-esc/v65-updateLookAnimation.txt`) makes the arm follow the pitch only for action 0; the null action is
  `0x1ff` (`docs/research/physics.md`, T-101), the "anything else" row of `docs/research/bot-weapon-rendering.md`. The
  port's `index === null ||` in `isRootSequence` (from T-149) was a port defect, not a sim value: fixed in
  `render-kit/animation/body-animation.ts`, with the evidence in its comment, and pinned by
  `body-animation.test.ts` "the null action is not a root pose".
- **Oracle changed (named):** V65's find text is gone, so V65 is retired and its inverse V65i (the null clause put
  back) added, in `work/t369-close/mutants-v3.json` (49 mutants; every anchor of both lists matches the tree once).
  V65i: KILLED by the new test, the file restored byte-identically.
- `bun test src/render-kit/animation src/renderer`: 511 pass, 1 fail (`loaded-world.test.ts`, no agent-browser on PATH,
  not T-369's) (`work/runs/*/t369-v65-unit.result`).
- Sent to validation.

- Typecheck fix (Stop-hook gate, TS18047): without the null clause `index >= 10` no longer narrowed, so
  `isRootSequence` reads `index === 0 || (index !== null && index >= 10 && index <= 16 && index % 2 === 0)` (same
  values for every index, null still false). **Oracle anchors changed (named):** V60 and V61 in
  `work/t369-close/mutants-v3.json` find the range test without the parentheses Prettier removed; same mutants.

### Validation 4: 2026-11-17, re-architect (black box): PASS

- **Fixed oracle, fresh snapshot (`work/t369-validate4/`).** `orig/` and `orig.sha256` taken at 21:08:56, after the
  orchestrator's tsc fix (a first run at 21:05 stopped at `mutate.py`'s start check because `body-animation.ts` changed
  under it; nothing was mutated, `run1-refused/`). `scripts/mutate.py` is byte-identical to Validation 3's; the lists are
  `work/t369-validate2/scripts/mutants.json` and `work/t369-close/mutants-v3.json` as of 21:08:32, every anchor present
  once. Result (`results.txt`, `mutation-v2set.txt`, `mutation-v3.txt`): 114 killed, 25 survived. The survivors are T04 T05 T10
  T11 T13 T17 T24 T25 T28 N02 N04 N09 N12 N15 N24 N27 N37 N38 V16 V20 V36 V40 V51 R01 R02, all of them on `equivalence.md`'s
  equivalent list. V39 was counted as killed by the 180 s hang, as in Validations 3 and the escalation. V13 V33 V52 V61
  V02 V05 V07 V12 V60 and V65i were killed by named tests. Every file was restored and checked by sha256 after each
  mutant (`*.restore-check.txt`), and the tree matched `orig.sha256` after the run.
- **V65 fix, evidence checked.** I disassembled the copy `work/unpacked/botzin.patch.exe` (sha256 `18a1eb2e…3e46b`,
  static only). At `bin:0x4a41d8` `cmp dword [esi+0x8a8],0` / `bin:0x4a41e2 jne 0x4a4203`, only action 0 gives the arm
  thread (`+0x8c0`) `tp` and `look` (`+0x8c4`) 0.5 (`bin:0x71c89c` = `0x3f000000`). Every other value gives `look`
  `tp`. The thunk `0x40989f` jumps to `0x4a4180`. In 0x120 bytes before each of the four callers (`0x4a9ab4`, `0x4a9b80`,
  `0x4b0458`, `0x4b065b`) nothing reads `+0x8a8`. The null action is `0x1ff` (`physics.md` T-101 note), and
  `packages/sim/src/action.rs` `body_view` returns `None` only for action 511. So `isRootSequence(null) === false` is the
  binary's rule ("anything else" row of `bot-weapon-rendering.md`). The tsc follow-up
  `index === 0 || (index !== null && index >= 10 && index <= 16 && index % 2 === 0)` gives `null` false and every number
  the same value as before. **Oracle change sound:** V65's find text is the new source, so V65 cannot run. V65i
  (the old clause put back) is its inverse and is KILLED by `body-animation.test.ts` "the null action is not a root
  pose". The V60/V61 anchor edit drops only parentheses; the mutations are the same.
- **Escalation tests, bar.** Each new test carries `// spec:` (`animation.md#mechanics`, `#drivers-decide-what-plays`,
  `#tests`, `bot-weapon-rendering.md#the-look-thread-attempt-2`, `#t-106-the-weapon-in-moving`,
  `bot-animation.md#thread-composition-t-155`) or a script and bin citation. No test cites `work/` other than the
  converted-data paths, which skip visibly. No mutant ids remain. The JSDoc lines are one-line statements of intent, as
  `typescript.md` requires. `transitions.test.ts` is merged into `bot-animator.test.ts`. The blend-translation tests sit
  beside `thread-pose.ts`, and the general-axis case compares with `Vector3.applyQuaternion`. The guided-missile tests use
  a synthetic shape plus a skipIf over the converted one. The root-pose test runs over all 27 sequences. ESLint passes
  (`eslint.out`), and Prettier passes on every test file and the spec.
- **Allocation:** Validation 1's four-bot records (`work/runs/5d9cb67-55f6cc193d481800/t369-val-alloc-{1,2}`) are
  reused. Since then the only source changes are the `warn` default parameter (called only on a refused clip),
  formatting, and `isRootSequence`'s body, a chain of comparisons that returns a boolean and creates no object. Both
  `onRootAction` branches already ran per frame before, so no new path runs.
- **Done when / oracle line:** pose state and mechanics are done. The per-shape data in the GPU content cache is carried
  by T-390, and the sequence choice by T-383; both are open and depend on T-369 closed. Covers is present. Classic and
  test:e2e match mode wait for the batch boundary (owner rule).
- **Checks:** `bun test src/render-kit/animation src/renderer`: 511 pass, 1 fail
  (`work/runs/100bd87-6b10c2c45e0d5031/t369-val4-unit.result`). The failure is `loaded-world.test.ts`, which needs
  agent-browser on PATH and is not T-369's. `tsc --noEmit -p .`: exit 0 (`…/t369-val4-tsc.result`). doc-links:
  `PASS doc-links check: 3377 citations in 740 files, 47 Covers entries, 0 broken`.
- **Open (non-blocking):**
  - `thread-pose.ts:322` is still not Prettier-formatted. It is one line wrap, and lint-staged formats it at commit;
    T07's anchor survives the wrap.
  - `clip-sampler.ts`'s header and the `createClipPlayer` JSDoc still say "linear" tracks only, and have no
    `// spec: …#mechanics` line.
  - The commit of the V65 fix needs `Spec-unchanged:`, because `animation.md` does not state the null rule.
- **Verdict:** PASS.

### Closed: 2026-11-17, orchestrator

- Validation 4 PASS on the fixed oracle. Its open notes done before the commit: `clip-sampler.ts` header and
  `createClipPlayer` JSDoc name step tracks and cite animation.md "Mechanics"; `thread-pose.ts` Prettier-formatted
  (whitespace only). Classic and test:e2e match mode run at the batch boundary (owner rule, 2026-11-17).
