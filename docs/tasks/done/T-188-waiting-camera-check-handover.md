# T-188: `waiting-camera` check samples the turn hand-over

- **Goal:** G4
- **Agent:** orchestrator (the check is the orchestrator's; a worker may propose the change)
- **Oracle:** PASS when `e2e/waiting-camera.ts` "the same client is in mode bot on its own turn" samples only frames
  inside the client's own turn (after the turn starts and before its shot or end of turn), with the cited rule for
  where the hand-over ends (`game.cs:523`, `837-864`, T-170, T-178), and the suite passes 6/6 in five runs in a row.
- **Attempts:** 2/3
- **Depends on:** T-178

## Objective

The check judges the acting client's camera mode only inside its own turn, so a sample taken during the hand-over no
longer fails it.

## Done when

- [x] The window the check samples is cited from the turn rules (resolved in the readout instead: mode, phase and turn now come from one snapshot; rule `game.cs:1040-1062`, `850-856`)
- [x] Five runs in a row pass 6/6 (`work/s-0109l/waiting-1..5.log`)

## Notes / evidence

- Failed once on T-182's tree (modes `botOrbit`, `bot`; `work/s-0109e/waiting.log`) and once on T-184's
  (`bot`, `item`; `work/s-0109j/waiting.log`); both passed 6/6 on rerun. Neither task touched camera modes. The extra
  mode is the previous turn's orbit (`botOrbit`) or the end-of-turn item focus (`item`, `game.cs:837-848`), sampled at
  the edge of the client's turn.

### Attempt 1 finding: (a) the check pairs a stale `mode` with a newer turn id and phase

Not a port bug. `cameraState()` returns `mode` from `rigState.mode` and `modePhase`/`modeTurnClient` from `latest.hud`
(`apps/game/src/renderer/match-engine.ts:2419-2422`). `rigState.mode` is written only by `routeLook` -> `rigTarget` ->
`director.update(...)` (`match-engine.ts:934-940`), which the input source calls with the snapshot from BEFORE the tick
(`net-driver.ts:97` `inputs(latest, next)`, `input-source.ts:53`), while `latest` is replaced right after the tick
(`net-driver.ts:110,144`). So at a hand-over, a sample can read the new turn's `turnClient`/`phase` with the previous
tick's mode. That explains all four failures: acting client `botOrbit` (previous turn's orbit; s-0109e, s-0109k), acting
client `item` (end-of-turn item focus, `game.cs:837-848`; s-0109j), waiting client `bot` (its own previous turn;
s-0109k/waiting2). The rule itself is unchanged: from `nextTurn` the acting client's control object is its bot and the
others get `setOrbitMode(bot)` + `setControlObject(Camera)` (`game.cs:1040-1062` `controlPlayer`, `850-856`
`focusOnObject`; per-client Camera `game.cs:523`; T-170 item focus, T-178 `botOrbit`). `director.update` already yields
the right mode for the snapshot it reads (`camera-rig.ts` `update`), only the pairing in the sample is off by one tick.
Not run: three suite runs not needed, the lag is shown by the call order above (a rerun would still be flaky by design).

Proposed window (state key, not time): judge a sample only when the same page's previous sample had the same
`(turnClient, phase)`, i.e. the turn id and phase did not change since the last read, so the mode has had a tick to follow
(sampling is ~100 ms, a tick is shorter). The first sample after any change of turn id or phase is skipped. Cleaner
alternative if the owner prefers atomic samples: store the snapshot's `hud.phase` and `hud.turnClient` in `rigState` inside
`rigTarget` and return those as `modePhase`/`modeTurnClient` (the doc comment already says so); then the check needs no
key and the existing filters stay.

```diff
--- a/apps/game/e2e/waiting-camera.ts
+++ b/apps/game/e2e/waiting-camera.ts
@@ type Sample = {
   client: number;
   mode: string;
   phase: string;
   turnClient: null | number;
+  /** False for the first sample after this page's turn id or phase changed: `mode` still comes from the tick before. */
+  settled?: boolean;
 };
@@ sampling loop
-      for (const sample of now) {
-        if (sample !== undefined && sample !== null) {
-          samples.push(sample);
-        }
-      }
+      for (const sample of now) {
+        if (sample !== undefined && sample !== null) {
+          // `mode` is computed from the snapshot before the tick, `phase`/`turnClient` from the one after
+          // (`net-driver.ts:97,110`): the sample right after a turn or phase change pairs them across the hand-over.
+          const previous = samples.findLast((s) => s.client === sample.client);
+
+          sample.settled =
+            previous?.turnClient === sample.turnClient &&
+            previous.phase === sample.phase;
+          samples.push(sample);
+        }
+      }
@@ waitingSamples / startSamples / actingSamples
-        (sample.phase === 'starting' || sample.phase === 'active')
+        sample.settled === true &&
+        (sample.phase === 'starting' || sample.phase === 'active')
```

(apply the `settled` condition to all three filters; the `startSamples` filter gets `sample.settled === true &&` too.
The "both clients seen waiting and acting" check keeps working: each turn lasts many samples.) Oracle for the change: five
runs in a row 6/6.

## Questions

## Attempt log

### Attempt 1 (2026-11-09, worker)

- Approach: read the check, `cameraState` seam, director, net-driver call order, game.cs lines; no suite run.
- Result: outcome (a), diff in Notes. No repo files edited; check change left to the orchestrator.

### Attempt 2 (2026-11-09, worker): product fix, browser runs pending

- Fix (coordinator's choice): `createModeReadout` in `apps/game/src/match/camera-rig.ts` records the mode with the `hud.phase` and
  `hud.turnClient` of the snapshot `rigTarget` read; `cameraState()` returns `mode`, `modePhase`, `modeTurnClient` from it
  (`match-engine.ts`). Rule: `game.cs:523`, `837-864`, `1040-1062`; the stale pairing came from `received` replacing `latest` between draws.
  The check is unchanged. Test: `camera-rig.test.ts` "the mode readout across a turn hand-over".
- Narrow checks: game typecheck and lint pass; `camera-rig.test.ts` 31/31; `bun test src/renderer src/match` has 14 failures
  (sim-create refused on the WASM, T-190 schema edits in progress, and `agent-browser` not on PATH outside `bun run`), none in touched code.
- Five-run oracle: runs 1-3 died on "page ready" (T-190 tree), not counted; the orchestrator runs the five.

- **Orchestrator review (2026-11-09): PASS.** Cause: `cameraState()` paired the rig's mode from the pre-tick snapshot
  with phase and turn from the post-tick one. Fix (owner-free choice of the orchestrator): `createModeReadout` records
  all three from the snapshot `rigTarget` read; the check `e2e/waiting-camera.ts` is unchanged. Suites
  (`work/s-0109l/`): Classic 10/10, e2e, MVP 7/7 twice, presets, `waiting-camera` 6/6 five runs in a row, completion
  line (after the T-190 turbo fix). Done.
