# T-101: Where the player's action thread restarts (muzzle phase origin)

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when all of these hold. (1) Every code path that sets the action thread's position to 0 or changes
  its sequence on the server is named with a `bin:` citation (at least `Player::setActionThread` `bin:0x4a4de0`,
  `setRootThread`'s target `bin:0x4a1bb0`, `updateActionThread` `bin:0x4a1100` -> `0x4a1040` -> `pickActionAnimation`
  `bin:0x4a57e0`, and the first `updateAnimation` after spawn). (2) One batched Proton capture (`trace-events` or
  breakpoints on `bin:0x4a4de0` and `bin:0x4a1bb0` logging the server tick) records, **every server tick**, the
  current action `Player+0x8a8` and the action thread's sequence and `pos`, around: a spawn and its landing, a script
  placement (`setTransform`), a jump or fall landing, `setNormalAnim` from `shotrifleroot`, and at least four `root`
  shots. (3) A new integration test replays that capture against `botzin-sim` with **no fitted constant**: the sim's
  `BotState.action` (reset where the code in (1) resets it) predicts the recorded `pos` at every recorded tick to
  within `1e-4`, and every `root` launch of the new capture and of `work/traces/t-086-phase2` to within **0.003 units**
  (`muzzle_phase_golden` held-out residuals are 0.0012 to 0.0028). (4) `cargo test -p botzin-sim -- --include-ignored`,
  `cargo test -p botzin-game-schema` and `pnpm --filter @botzin/cite-check start` pass, and the "phase origin
  `HYPOTHESIS`" marks for T-086 (a) in `docs/research/physics.md`, `docs/research/sim-core.md` and the
  `script:base/server/weapon.cs:155` note in `packages/game-schema/mapping/game-rules.json` are removed or reduced to
  what the capture did not cover. Strong oracle (golden trace replay, `docs/architecture/validation.md`).
- **Attempts:** 1/3
- **Depends on:** T-086 (closed; split from its item (a), 2026-10-31). One Proton launch at a time; check `pgrep` for
  `umu-run`/`winedbg` first.

## Objective

Find the tick at which Botzin's server sets a player's action thread back to 0, so the sim's muzzle point has the
original's phase as well as its rate.

## Done when

- [x] Reset paths decompiled and cited (oracle 1)
- [x] Capture made with provenance in its README (oracle 2)
- [x] Sim resets `BotState.action` where the code does; replay test passes with no fitted constant (oracle 3)
- [x] Oracle 4 commands pass; research docs and mapping note updated
- [x] If the capture shows the client's `EquipItem` switches the pose: the sim sets `pose = shotRifle` on the
      server's `equipItem` path (`script:base/server/player.cs:1445`, `:1511`) with a test; otherwise state why the sim
      keeps `root`

## Notes / evidence

Read first: `docs/tasks/blocked/T-086-flight-and-wind-hypotheses.md` (or `done/`), attempts 2 and 3 and the reviews;
`docs/research/physics.md` "Flight, explosion and wind (T-086)" (a); `work/traces/t-086-phase2/README.md`.

Already recovered (do not redo): the muzzle chain (`muzzle_rig.rs`), the static `shotrifleroot` pose (0.0007 units),
the rate `0.032 / 10.0333` per tick (313.5-tick loop), `setRootThread` (`bin:0x4a1bb0`) returning on an unchanged
sequence. Unknown: the origin. Attempt 3's candidates: 31 ticks after `setNormalAnim` at tick 167776, one loop before
shot 1's placement, or a spawn landing about 29 ticks after `process_add` at tick 47456; plus a 0.28-key (0.59-tick)
sub-tick offset to explain (a partial first advance in the tick that sets the thread is one candidate,
`HYPOTHESIS`).

Capture rules learned in T-086: never call `getMuzzleVector`/`getMuzzlePoint`/`getImageLastPower` through an injected
`Con::evaluate` (the recorder's breakpoint at `bin:0x4c53c9` stops it and the game crashes); start loops with
`schedule`; no `%` locals at top level; pad `echo` lines to flush `console.log`. List every write in the run's
provenance.

Why this does not block the MVP (T-086 blocked review, 2026-10-31): the sim is deterministic on every peer, so the
phase only affects parity with the original. The muzzle error is at most 0.04 to 0.08 units; over the 22 golden shots
it moves the impact by at most `error / cos(angle between velocity and surface normal)`, 0.05 to 0.5 units for most
shots and up to 1.9 on two grazing hits (`t-072-golden-3` shot 4, `t-005-run3` shot 4), against
`damageRadius = 20` (`script:base/server/weapons/singlecannon.cs:88`).

`GOLDEN_HASH_10000` will change when the reset rule lands; re-pin it and state the cause.

## Questions

## Attempt log

### Attempt 1 static phase: 2026-10-31, re-analyst (Codex)

- **Tried:** Compared both stock `player.cc` and `tsThread.cc`; REA Ghidra on the work copy, and instruction inspection where Ghidra did not define `0x4a4de0`. Traced creation, setters, tick ordering, recovery, jump, unmount and picker; prepared `work/t-101/capture-plan.md` with scenario and exact reads. No original launch or code change.
- **Learned:** `bin:0x4a1100` is recovery-state update, actual action updater `bin:0x4a4ff0`; recovery can transition directly at `bin:0x4a11b9`. `bin:0x4a1bb0` selects a changed root at position 1 when action is root (cyclic clamp `bin:0x650f40`); unchanged index is a no-op. Thread constructor uses sequence 0/position 0 (`bin:0x651000`); server advance is gated (`bin:0x4a59d0`) and precedes state/physics and updater (`bin:0x4b054a`, `0x4b0625`, `0x4b0790`). Full path inventory and qualifications: `docs/research/physics.md`; handoff: `docs/mail/T-101.md`.
- **Oracle:** Not run: this is the explicitly requested static checkpoint, and the required single Proton capture and replay remain. Attempts deliberately remains 0/3 until the full attempt completes.

### Attempt 1 capture and implementation: 2026-10-31, re-analyst (Codex)

- **Tried:** One Proton launch on isolated display `:101`, after the requested process check; capture and full write provenance are in `work/t-101/capture/README.md`. Ported the observed selector, equip pose and retained `StartFire` muzzle sample; added no-fit replay tests for this capture and the T-086 capture. Re-pinned the rollback hash because action playback and the sampled muzzle are now state.
- **Learned:** The muzzle is sampled at `bin:0x4c53c9` in `Power -> StartFire`, 32 ticks before the old capture's fire transition; `script:base/server/weapon.cs:88` stores it for `:119`. Recorded player-update action states match to `1e-4`; five new and six old root launches match within `0.003` with no fitted phase. The replay supplies captured movement observations, so it does not establish full movement replay parity.
- **Oracle:** FAIL / incomplete. The capture has no direct read on 31 ticks for one player and 1,674 for the other because `bin:0x4b0120` is not called once per global tick. The ignored per-tick coverage assertion fails accordingly. Another authorized launch is needed, instrumenting `bin:0x48dd60` every global server tick as described in `work/t-101/capture-plan.md`. Scripted action indices above 8 and their sequence durations remain unsupported. Task remains open.
- **Checks:** `cargo test -p botzin-game-schema` passed; `cargo test -p botzin-sim --no-fail-fast -- --include-ignored` passed 148 unit tests and both no-fit replays, and failed the missing-read assertion plus unrelated `collision_golden` (`no start marker`). `pnpm --filter @botzin/cite-check start` reports two malformed citations in the separate `docs/research/statics-foliage.md` work. The required completion chain stopped at root lint on a broken Markdown label in the separate `docs/tasks/open/T-103-terrain-base-pass.md` work; `pnpm format:check`, `pnpm typecheck`, and a separate `pnpm test` retry passed (the first test run timed out while competing for the Rust build lock). The chain and oracle have not passed.

### Attempt 1, authorized corrected capture: 2026-10-31, re-analyst (Codex)

- **Tried:** One separately authorized Proton launch on display `:121`, after confirming no `umu-run`, `winedbg` or `wineserver`; sampled each live player at `bin:0x48dd60` in addition to player-update and setter sites. Four root shots, initial spawn and landing, placement, fall/landing, equipment and normal-animation reset are in the same capture. Every debugger buffer write, UI action, and instrumentation effect is in `work/t-101/capture2/README.md`; Proton and display were closed.
- **Learned:** Across 9,655 global clocks the two tracked players have 7,927 and 2,455 direct samples. The per-tick coverage test and no-fit action replay pass to `1e-4`. The four new root launch errors are 0.000437, 0.000512, 0.000207 and 0.000351 units; all six old root launches also pass `0.003` without fitting phase. Replay inputs include captured motion observations, so full physics replay is not established. Scripted action indices above 8 remain unsupported.
- **Oracle:** Items 1–3 PASS. Item 4: `BOTZIN_T081_TRACE=work/traces/t-081-run2 cargo test -p botzin-sim -- --include-ignored`, `cargo test -p botzin-game-schema`, and `pnpm --filter @botzin/cite-check start` PASS. The T-081 override selects its complete trace; the default `t-081-run` is an abandoned incomplete trace. The generic `trace-capture verify` additionally reports its unrelated damaging-shot requirement as FAIL because these T-101 shots are blocked; provenance, trajectory, damage and events checks pass. Attempts remains 1/3.

- **Completion line:** `pnpm lint && pnpm format && pnpm typecheck && pnpm test` PASS (with the documented T-081 trace override available).

## Closed (2026-10-31, orchestrator)

PASS on re-run: all `botzin-sim` suites with `--include-ignored` pass (incl. `action_origin_capture`,
`action_origin_old`, `muzzle_phase_golden`; T-081 trace override set), `botzin-game-schema` passes, `cite-check` PASS
(546). The worker moved the file to `done/` itself; verified before keeping it. Limits noted by the worker: scripted
actions above index 8 unsupported in the replay selector; the generic `trace-capture verify` damaging-shot check does
not apply to this scenario (shots blocked).
