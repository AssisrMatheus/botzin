# T-336: The allocation gate's settle holds three shot cycles

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when all of these hold:
  1. `bun run e2e/run.ts --mode allocation` (from `apps/game`, real GPU, through `tooling/run-record`) presses the
     trigger from READY on, and opens the window only once 6 s, 3000 drawn frames AND 10 shot events (owner, 2026-11-17; was 3) (the HUD shot
     witness T-333 uses) have passed since READY; the run's report line prints the settle's frames, ms and shot count.
  2. A settle that reaches the harness timeout without 10 shot events is INVALID (exit 3), not a FAIL.
  3. The real-clock window still holds a shot: `explosion-director.ts advance` and `debris.ts advance` sites still
     appear in the report (proposal part E coverage rule); lengthen the window if not, never drop the sites.
  4. The `--plant` control still FAILs on its planted site in one run on the same key as a clean run.
  5. `allocation-profile.test.ts` passes; the gate's header comment (part E) and `docs/architecture/tooling.md` state
     the new settle.
- **Attempts:** 2/3
- **Depends on:** T-333

## Objective

The first shot, damage and explosion of a match deoptimise the hot frame functions for 200 to 1000 frames
(T-327 attempt 4, `work/t-327/exp/out/t4-deopt-bursts.txt`); they fall in the settle, not in the window.

## Done when

- [x] Item 1 (re-run, N = 10: `work/runs/dc77178-ed790c4b01b5707b/t336-n10.log`, real-clock settle 48386 ms, 10712 frames, 10 shots; manual 13653 ms, 3035 frames) (first, N = 3): `work/runs/dc77178-e6d1166f9be194b8/t336-allocation-b.log`: real-clock "settle of 17914 ms, 4266 frames and 3 shot events"; manual 13865 ms, 3020 frames, 0 shots (no trigger there)
- [ ] Item 2: INVALID exit 3 on a settle without 3 shots is code-only (`SettleShort` -> `spoiled` -> `invalidWindows`, the T-334 path); no live 3 min run done. Validator to judge.
- [x] Item 3 (N = 10 run: `debris.ts:234 advance` present; explosion-director sites present as `orientFromDirection`, `rotateAbout`, `spawn`, the `advance` frame at line 259 is gone because peers edit `explosion-director.ts`; for the validator) (N = 3): same log lists `debris.ts:234 advance` and `explosion-director.ts:259 advance` sites
- [x] Item 4 (N = 10: `work/runs/dc77178-*/t336-n10-plant.result`, see Attempt 2) (N = 3): `work/runs/dc77178-0bc117a42869f26c/t336-allocation-plant.log`: PASS, planted-leak FAILs RECURRING on both clocks. Not the same key as the clean run (peers T-329/T-335 edit the shared tree between runs; keys e6d1166f... vs 0bc117a4...).
- [x] Item 5: `bun test e2e/allocation-profile.test.ts` 17 pass; header comment part E and `docs/architecture/tooling.md` updated

## Notes / evidence

- Owner decision 2026-11-17 (orchestrator question 0(a)): approve the re-architect's proposal in
  `docs/mail/T-314.md`, with N = 3 shot events. The settle stays at least 6 s and 3000 frames.
- Code: `apps/game/e2e/allocation.ts` (`SETTLE_MS`, `SETTLE_FRAMES`, `SETTLE_START`, the settle loop near line 330,
  the trigger presses near line 76). Proposal: `work/t-314-gate/proposal.md` sections 5E and 7.
- This is an oracle change for T-214, T-314 and T-327..T-331: the workers of those tasks never edit it; an Opus
  validator checks it before the children are judged by it.
- Write paths: `apps/game/e2e/allocation.ts`, `apps/game/e2e/allocation-profile.ts`,
  `apps/game/e2e/allocation-profile.test.ts`, `docs/architecture/tooling.md` (the allocation gate paragraph),
  `tooling/index.md` if a flag changes, `work/t-336/`, this file. Not `apps/game/e2e/allocation-sites.ts` (the
  orchestrator's), not `browser.ts`, not `levers.ts`, nothing under `apps/game/src`.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-17)

- Changed `apps/game/e2e/allocation.ts` once (prepared in `work/t-336/`, patch `patch.mjs`): `settleStart(shoot)` presses the trigger from READY and counts HUD shot events; settle waits for 6 s, 3000 frames and (real clock) 3 shots; `SettleShort` after 180 s is INVALID; report line prints settle shots. eslint --fix reordered two items.
- First run `t336-allocation` died before the settle ("timed out waiting for the match" x3, key dc77178-b024894560beb6ed, peers ran at once); clean rerun above. The clean run FAILs on port sites (debris, singlecannon-effects, match-driver, decals): site fixes, out of scope.
- Real-clock settle takes 18 to 26 s at this frame rate.

### Validation (2026-11-17, Opus re-architect) - PASS

- **Citations.** Owner decision N = 3 (task Notes, `docs/mail/T-314.md`); the header comment part E cites T-336 and
  T-327 attempt 4. `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 2876 citations in 660 files,
14 Covers entries, 0 broken`.
- **Oracle.** Item 1: `work/runs/dc77178-e6d1166f9be194b8/t336-allocation-b.{result,log}` (`FAIL game e2e`, exit 1 on
  unaccepted port sites, out of T-336's scope): "settle of 17914 ms, 4266 frames and 3 shot events" (real clock),
  "13865 ms, 3020 frames and 0 shot events" (manual). Item 3: the same log lists `debris.ts:234 advance` and
  `explosion-director.ts:259 advance`, and the real-clock window JSON has `"shots":3`. Item 4:
  `work/runs/dc77178-0bc117a42869f26c/t336-allocation-plant.result` `PASS game e2e`; `planted-leak.ts:30` FAILs
  RECURRING on both clocks after a "25853 ms, 3026 frames and 4 shot events" settle. Item 5: `bun test
e2e/allocation-profile.test.ts` re-run here, 17 pass. Records are not on the current tree's key (peers edit
  `apps/game/src`); `allocation.ts` mtime (08:25:41 local) precedes both runs (13:29Z, 13:30Z) and both logs print
  the new settle line, so both ran the T-336 gate.
- **Item 2 (code review, accepted without a live run).** At `SETTLE_TIMEOUT_MS` (180 s) with 3000 frames drawn and
  fewer than 3 shots, `SettleShort` is thrown, caught beside `StateLost`, returned as `spoiled(...)`, pushed to
  `invalidWindows`, and `run.ts` exits `INVALID_EXIT_CODE` (3): the same path T-334 proved live with
  `--reload-mid-window`. Forcing it live needs a code edit (no flag stops the trigger), so a live run is not worth it.
  Edge case: if fewer than 3000 frames are drawn by 180 s, the existing "the settle drew N frames only" error still
  fires and the run FAILs. That was already the behaviour, and a game that draws under 17 fps is a real fault.
- **Item 4 key.** The oracle's "same key" is there so the plant control proves the same gate the clean run used. The
  logs show that, and peer edits under `apps/game/src` cannot affect whether a planted 16 B per-frame site is caught.
  Accepted; re-running both would not land on one key either while peers edit.
- **Can it hide a real allocation?** No. A per-frame site recurs in every window frame. A per-shot site still meets
  shots in the window: part E's shot witness, lengthen and INVALID rule is unchanged, and this window held 3. Only a
  site that allocates during the first three shot cycles (about 18 to 26 s) and then stops moves out of the window.
  That is bounded warm-up such as a deopt or a pool filling, not per-frame allocation. A pool that keeps growing with
  shots still shows in the window.
- **Frames.** None; the oracle compares no frames.
- **Diff.** None against invariants or owner rules. The settle's timers are cleared before the window starts its own
  (`SETTLE_STOP`). `docs/architecture/tooling.md` states the new settle.
- **Verdict.** PASS.

### 2026-11-17 orchestrator: owner raises N to 10

T-331's gate runs (`work/runs/dc77178-241ddddf5e7a77b8/t331-allocation-d1`, `-d2`) still FAIL on per-shot code
(`camera-rig orbitPose`, `thirdPersonPose`, `route`, `match-audio handleTick`) that the 120 s diagnostic
(`work/t-327/exp/out/T331c4.heapprofile`) shows clean: it stays in a low V8 tier after 3 shots. Owner decision
2026-11-17: settle until 10 shot events (and 6 s, 3000 frames). Attempt 2: change N, keep the 180 s SettleShort
INVALID path only if 10 shots fit (else raise its limit and say why), re-run oracle items 1, 3, 4.

### Attempt 2 (re-analyst, 2026-11-17): N = 10

- `SETTLE_SHOTS` 3 to 10 in `allocation.ts` (one copy-in from `work/t-336/a2.ts`), comment part E and `tooling.md` updated. The 180 s `SETTLE_TIMEOUT_MS` kept: 10 shots took 48 s, and 3 settle tries plus the manual clock stay under the 720 s job limit (3 x 210 + 30).
- Clean run `work/runs/dc77178-ed790c4b01b5707b/t336-n10.log`: FAIL only on port sites (`debris.ts:234 advance` and others), not a gate fault. Plant run `t336-n10-plant`: see its `.result` (key differs: peers edit the tree).

### Validation (2026-11-17, Opus re-architect, attempt 2: N = 10) - PASS

- **Citations.** The owner decision (N = 10) is in the orchestrator note above. `SETTLE_SHOTS = 10`, the header
  comment part E and `docs/architecture/tooling.md` say 10. The diff's only other change is the reason comment on
  `SETTLE_TIMEOUT_MS`.
- **Oracle.** Item 1: `work/runs/dc77178-ed790c4b01b5707b/t336-n10.{result,log}` (`FAIL game e2e`, exit 1 on
  unaccepted port sites, outside T-336) settles the real clock in 48386 ms, 10712 frames and 10 shot events, and the
  manual clock in 13653 ms, 3035 frames and 0 shots. Its real-clock window JSON has `"shots":3`. Item 4:
  `work/runs/dc77178-20dde8dd5795f365/t336-n10-plant.result` gives `PASS game e2e`: `planted-leak` FAILs RECURRING on
  both clocks after a settle of 48267 ms, 10927 frames and 10 shot events. The keys differ because peers edit
  `apps/game/src`. Both logs print the 10-shot settle line, so both ran the same gate, and this is accepted as in
  attempt 1.
- **Item 3.** The name `explosion-director.ts:259 advance` disappeared because the code moved, not because the gate
  dropped it. The working-tree `explosion-director.ts` was rewritten by peers (+96/-28 uncommitted, `advance` now at
  line 420), so that allocation site no longer exists under that name. The window still holds a shot's explosion work:
  `explode` (frame 1819), `spawn` (5 frames, 483..1819), `orientFromDirection` (45 frames, 0..1860), `rotateAbout`,
  `randomDirection`, `debris.ts:133 launch`, `:182 bounce`, `:234 advance`, and `singlecannon-effects` `explode`,
  `lightExplosion` and `placeShockwave`, with 3 HUD shot events in the window. The coverage rule (part E) holds.
- **Item 2 and limits.** 180 s is 3.7x the measured 48 s for 10 shots. A `SettleShort` makes the window `spoiled`,
  and the retry loop requires `invalid.length === 0`, so it ends at once and never retries. Retries happen only when
  a 10 s window holds no shot, which is rare with the trigger pressed every 2 s. A typical run is about 4 min. The
  worst case (3 retried settles near 180 s plus slow boots) can pass 700 to 720 s. The harness then exits 124 with
  `TIMED OUT`, which is an invalid record and never a FAIL. Acceptable.
- **Frames.** None compared.
- **Diff.** None against invariants or owner rules.
- **Verdict.** PASS.
