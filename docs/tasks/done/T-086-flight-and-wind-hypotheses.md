# T-086: Settle the remaining flight, explosion and wind hypotheses

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when each of these is written as recovered in `research/physics.md` or `research/sim-core.md`
  with a `bin:`/`script:` citation, the sim matches it with a test, and `cite-check` passes: (a) the muzzle point
  (`sim-core.md:86`, `physics.md:155`); (b) shell deletion 500 ms after impact and its effect on `endTurn`
  (`flight.rs:55`, `physics.md:156`); (c) bot yaw in the explosion box (`physics.md:153`); (d) when wind re-rolls
  (`physics.md:175`). Also: `game-rules.json` entries for done tasks T-037/T-038 that are still `hypothesis` are
  resolved or re-pointed to an open task, the push-size entry (`:138`) reflects T-072, and `sim-core.md:55` no longer
  says bots do not move; `cargo test -p botzin-game-schema` passes with the new pinned counts. Any item that needs
  run-time evidence uses an existing golden trace first, then one batched Proton capture.
- **Attempts:** 3/3
- **Depends on:** T-005 (shares `packages/sim` and the mapping file; runs after it).

## Objective

Close the projectile and wind hypotheses the MVP audit found, and clean the stale mapping entries.

## Done when

- [x] (b)–(d) recovered and cited; sim tests. (a) rig, equipped pose and rate recovered; origin moved to T-101 (blocked review 2026-10-31)
- [x] Mapping and `sim-core.md` cleanup; schema tests pass

## Notes / evidence

MVP audit 2026-10-30. SingleCannon has no bounce or spread (`singlecannon.cs:101-102, 312-313`), so those stubs are
out of scope.

## Questions

- **(Answered 2026-10-31 by the orchestrator: approved; made in attempt 3.)** **Second Proton capture for (a)?** Attempt 2 used the one batched capture the brief allowed and it stopped early through my own script (the sampler
  called `getMuzzleVector` inside an injected script; the recorder's breakpoint at `bin:0x4c53c9` stopped the called function and the game crashed,
  `work/traces/t-086-phase/README.md`). Only the idle series (period 313.5 ticks) survived. Settling the phase needs engine times, so a second launch
  is needed; I did not make it. Proposed batch (new action files only, no tool edits; `pgrep` for `umu-run`/`winedbg` empty first): after the usual
  `equipPlayer`/`mountImage`, `setNormalAnim()` for player 0 (resets the action thread to position 0.9999 at a logged `getSimTime()`), then a real shot
  per delay (0.5 s, 3 s, 6 s, 9 s, a fresh `setNormalAnim` before each) with the trigger injected as in `work/t-072/actions`, echoing `getSimTime()` at the
  press and release. Then `key(delay) = 149.99 + 0.4784 x ticks (mod 150)` is tested against the launch's best key with no fitted constant. The
  sampler must not call `getMuzzleVector`/`getMuzzlePoint` through `Con::evaluate` directly (start loops with `schedule`), must not use `%` locals at top
  level, and needs padding `echo` lines to flush `console.log`. Optional extra: `$p.setItemAnim("rifle")` followed by a shot (the static pose predicts
  `(0.398, 1.215, 0.840)` at level aim). Needs the orchestrator's approval (the brief said ONE capture).

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** (a) decompiled the muzzle path (`bin:0x4c5430` -> `0x4d2920` -> `Player::getMuzzleTransform` `0x4a5e30`, `ShapeBase`
  `0x4d1fe0`/`0x4d29c0`; stock by structure) and replaced the five-parameter fit by forward kinematics over `player.dts` and
  `weapon.dts` (`packages/sim/src/muzzle_rig.rs`, data from `work/t-086/gen_rig.py`, independent numpy check
  `work/t-086/muzzle_fk2.py`); (b) decompiled `Projectile::explode` `bin:0x4b5360` (delete event, `add eax,0x1f4`), `onRemove` `0x4b1cf0`,
  `scriptOnRemove` `0x485b00`, and checked the five delete events of `t-005-run3`; (c) stock `resetWorldBox` + `m_matF_x_box3F_C`
  -> `WorldBox::player_yawed`; (d) every caller of `updateWind` (grep of `work/scripts/decompiled`) plus the `%g` structure of the
  recorded winds -> `%g` rounding in `update_wind` and `wind_vector`. Mapping: the 16 `hypothesis` entries (T-037, T-038) are
  `recovered`; `mapping_totals_are_pinned` is `(234, 0)`. `sim-core.md` rows for T-037/T-049 and the muzzle, deletion and
  not-modelled bullets rewritten; `physics.md` table rows and a new section "Flight, explosion and wind (T-086)".
- **Oracle:** `cargo test -p botzin-sim -- --include-ignored` -> PASS (136 lib tests, flight_golden 2, impact_golden 1,
  movement_golden 1, movement_walk_fall 1, muzzle_golden 1 new, rollback_gate 1, statics 4, t005_order 2, terrain_golden 3, all ok);
  `cargo test -p botzin-game-schema` -> PASS (10 ok, pinned `(234, 0)`); `pnpm --filter @botzin/cite-check start` -> `PASS cite-check: 530
script citations in 15 notes resolve, 0 failures`.
- **Output:** `GOLDEN_HASH_10000` re-pinned `0xd03c_5304_e7f7_6b12` -> `0x949f_c07d_0451_e83e` (wind direction `%g`-rounded and hashed,
  shell wind vector `%g`, shape-derived muzzle, yawed explosion box); rollback and determinism assertions unchanged. New tests:
  `muzzle_rig::tests` (4), `tests/muzzle_golden.rs` (9 shots within 0.045, needs `work/`), `tests::delete`, `damage_model::tests`
  (yawed box, yaw changes `%dist`), `tests::wind` (2).
- **Learned:** (a) the muzzle is a node chain, not a constant: at the best idle phase nine shots match to 0.001 to 0.005, so the
  structure and the head-pitch sign (positive down) are right; the remaining 0.04 is the idle-loop phase (key 93 calibrated, `HYPOTHESIS`).
  (b) the deletion is stock and 500 ms; `endTurn` runs 2500 ms after the explosion. (c) the yaw box is stock; only Botzin's own
  `resetWorldBox` is unlocated. (d) wind re-rolls at start and every 2 to 5 min, nowhere else, and every wind value is a `%g` string
  (all 19 recorded shots). No Proton capture, no memory write.
- **Next:** orchestrator: re-run the oracle, move the task to `done/`, update `progress.md` and `glossary.md` (terms in
  `docs/mail/T-086.md`). Open points, none blocking: idle phase, unyawed kill-volume and spawn boxes, one-tick `endTurn` ordering.

## Oracle review: 2026-10-30, re-architect (Opus), independent of attempt 1

**Verdict: FAIL.** (b) and (d) pass. (a) and (c) stay `HYPOTHESIS`. The mapping flips and the hash re-pin are acceptable,
with one note to fix. The three oracle commands pass (orchestrator re-run), but the oracle also requires each item to be
"written as recovered", and two items are not recovered.

- **(a) Muzzle point: `HYPOTHESIS` (fitted, and probably the wrong sequences).** The node chain and the
  `getMuzzleTransform` decompilation are sound. The phase is a fit, though: key 93 is the best of 51 constant phases
  against the same nine shots it is tested on (residual up to 0.042), so the test does not check the phase independently. Worse,
  the rig samples `root` and `look`, but a bot holding the cannon does not play those. `Player::setItemAnim`
  (`script:base/server/player.cs:1511 "%this.setRootThread(\"shot\" @ %itemtype @ \"root\")"`, `:1512` arm `"shot" @ %itemtype @ "look"`)
  runs from `equipItem` (`player.cs:1445`, reached by `serverCmdEquipItem`, `script:base/server/game.cs:1190`). `SingleCannon`'s
  image has `itemType = "rifle"` (`script:base/server/weapons/singlecannon.cs:250`), so the sequences are `shotrifleroot` and `shotriflelook`
  (`script:base/data/shapes/player/bot01/player.cs:13-14`; both are in `work/converted/.../bot01/player.glb`). `setRootThread`
  is Botzin's own code, not stock: the console method `bin:0x4a7070` (registered at `bin:0x70893e`, string `bin:0x7279d4`)
  -> thunk `0x4032f6` -> `bin:0x4a1b10`. That function looks the name up in the datablock's action list (`+0x424`, stride `0x1c`,
  count `+0xb94`) and calls virtual `+0x1d8` with the sequence. Stock `Player::updateAnimation` advances the action thread on
  the server only when `animateOnServer` is set (`vendor/tge14/.../player.cc:2284`). That flag is false for the default action
  (`player.cc:774`, `:2026`), so on the server the phase may be a fixed function of when the thread was set. A per-shot best
  phase that "lies anywhere in the loop" is what a wrong sequence would also produce.
  **To settle:** (1) decompile vtable `+0x1d8` (and `setArmThread`) for the start position, whether the server advances it,
  and the time scale; (2) find out which equip path the golden shooters took (`serverCmdEquipItem` -> `setItemAnim`, or
  `serverCmdUse` `script:base/server/inventory.cs:40` -> `mountImage` with no animation change); (3) redo the forward
  kinematics with `shotrifleroot`/`shotriflelook` at the derived phase. **Oracle:** every recorded launch matches at the
  phase the code gives, within the 0.001-0.005 seen at per-shot best phases, with no fitted constant. If the code leaves the
  phase to run time, one batched Proton capture reading the root thread's `pos` at fire time settles it.
- **(b) Deletion and `endTurn`: PASS.** The source is `bin:0x4b548f add eax,0x1f4`, the `ObjectDeleteEvent` chain into
  `scriptOnRemove`, and `weapon.cs:215`. The `t-005-run3` timing check is a real oracle (five events, `time - 500` = the
  frame of the last tick), and `tests::delete` covers it. The one-tick `endTurn` ordering is a correctly labelled residual
  inherited from T-005 (d) and does not block.
- **(c) Yaw in the explosion box: `HYPOTHESIS`.** AGENTS.md asks for a stock-vs-Botzin check. The attempt shows that the consumers read `+0x140..+0x154`,
  but not what writes that field in Botzin. The argument from stock code alone is not "recovered", and no golden bot had a yaw
  other than 0 or a quarter turn, so no trace tests it either. **To settle:** find the writer of `+0x140..+0x154`. Start at the
  player vtable's `setTransform` slot (vtable `0x7270ec`), follow it into `SceneObject::setTransform`, and confirm
  `mObjToWorld.mul(box)` (an indirect call through the `m_matF_x_box3F` function pointer, or the inlined eight-corner min/max).
  If that fails, add the read of `+0x140..+0x154` on a bot at a non-quarter yaw to the same batched capture as (a).
  **Oracle:** the decompiled writer (or the measured box) matches `WorldBox::player_yawed` bit for bit.
- **(d) Wind re-roll: PASS.** The caller inventory (`game.cs:389`, `:1507`, cancel `:155`, early return `:1486`) is complete. The
  `%g` rounding is justified: TorqueScript values are strings, so `SPC`, `VectorNormalize` and `VectorScale` all go
  through text, and the 19 recorded winds (each component the `f32` of a six-digit decimal, length 0.9999996) confirm it.
  `update_wind` also ports the `VectorLen < 0.0001` -> `"0 1 0"` fallback (`turn.rs:438`).
- **Mapping: PASS with one fix.** All 16 `T-086` entries carry a `bin:`/`script:` cite and a note that points to recovered
  research with a replaying oracle. Fix: the `weapon.cs:155` entry says "the muzzle point is recovered too". Reword it to say
  that the launch velocity is recovered and the muzzle point is open under T-086 (a). The `bin:0x727a14` entry keeps
  "`+0x68` is `bottom`" as a value-based reading. That is acceptable because it is stated.
- **`GOLDEN_HASH_10000` re-pin: legitimate.** It is a determinism and regression pin of the sim's own output, not a parity
  oracle. The four causes are documented, and the determinism and rollback assertions did not change. Expect another re-pin
  when (a) changes the muzzle point.

**Remaining scope for attempt 2:** (a) and (c) only. The task stays in `open/` at attempt 1/3. Do not edit `muzzle_golden.rs`'s
tolerance or the phase to make the test pass. The new test must take its phase from the code path above.

### Attempt 2: 2026-10-31, re-analyst (Sonnet)

- **Tried:** (a) decompiled the `setRootThread` path (`bin:0x4a7070` -> `0x4a1b10` -> vtable `+0x1d8` = `0x4a1bb0`), `Player::setActionThread`
  (`0x4a4de0`), `updateAnimation` (`0x4a59d0`) and `processTick` (`0x4b0120`); checked which equip path the golden shooters took (their injected
  scripts in each `run.txt`); ported the `shotrifleroot`/`shotriflelook` rig (`RIFLE_CHAIN`, `muzzle_offset_for`, `flight::muzzle_point_after_equip_item`);
  one Proton capture of an idle bot (`work/traces/t-086-phase`, `work/t-086/capture`). (c) followed vtable `0x7270ec` slot `+0x74` to the writer and ported
  `m_matF_x_box3F_C`. Mapping note for `weapon.cs:155` reworded.
- **Oracle:** `cargo test -p botzin-sim -- --include-ignored` PASS (141 lib tests, every integration test, `muzzle_golden` 9 shots within 0.045 with the
  unchanged key 93 and tolerance); `cargo test -p botzin-game-schema` PASS (pinned `(234, 0)` unchanged); `cite-check` PASS (see the final run below).
  The oracle also requires (a) written as recovered with a sim test that fits nothing: **not met**, see below. (c) is met.
- **Output:** `GOLDEN_HASH_10000` unchanged. New tests: `matrix_times_box_*` (2, the first bit for bit over 2000 yaws),
  `the_equipped_pose_matches_numpy_and_has_no_phase`.
- **Learned:** (c) **recovered**: `Player::setTransform` `bin:0x4a5d90` (slot `+0x74`) -> `Player::setPosition` `0x4a5ab0` -> `SceneObject::setTransform`
  `0x601050` -> `resetWorldBox` `0x5face0` -> `ds:0x9019f0` = `m_matF_x_box3F_C` `0x5a7350`; the sim port is line for line (details `physics.md` (c)).
  (a) **not recovered**: (i) the golden shooters never ran `setItemAnim` (they mount the image with `equipPlayer`/`mountImage`; `setItemAnim` is reached only
  from the client's `EquipItem` command), so `root`/`look` is right for them and `shotrifleroot` is not what they played; `shotrifleroot` is a static pose for
  the chain (no phase) and is ported separately. (ii) The server advances the action thread by `TickSec` every tick (Botzin sets `animateOnServer` at
  `bin:0x4a4e77` and `processTick` calls `updateAnimation`, `0x4b054a`), so the phase is `ticks since the last reset to 0 x 0.4784` keys; the original's
  idle muzzle repeats with a period of 313.5 ticks as predicted. (iii) The reset ticks (spawn, return to the root action) are run-time state; no golden
  trace holds an engine time, so no recorded launch can be matched at a phase the code gives. Per-shot best keys fit to 0.0004 to 0.0017, so only the phase is
  unknown. (iv) The capture died on its fifth action (my sampler's `getMuzzleVector` inside `Con::evaluate` hit the recorder's breakpoint); the rifle,
  `setNormalAnim` and teleport phases did not run.
- **Next:** orchestrator decision on the Questions entry (a second, corrected capture), or accept (a) as "rig recovered, phase `HYPOTHESIS`" and split the phase into
  its own task. Do not loosen `muzzle_golden.rs` or replace key 93 by a fitted number.

### Attempt 3: 2026-10-31, re-analyst (Sonnet)

- **Tried:** the approved second Proton capture (`work/traces/t-086-phase2`, README there; `trace-events`, new action files `work/t-086/capture2/actions`, no tool edit, no
  `getMuzzle*` call, every write listed in `run.txt`): eight shots from one bot at rest and one pitch, shot 1 and 8 in `shotrifleroot` (client `EquipItem`, `setItemAnim("rifle")`),
  shots 2 to 7 in `root` after `setNormalAnim` at logged ticks; the muzzle-read tick is the `image_state StartFire -> fire` tick of `events.txt`. Decompiled `bin:0x4a1bb0`
  (`setRootThread`'s vtable target) and `bin:0x4a1100`. Ported: `BotState.action` (`ActionThread`, schema `ActionPose`), the 150 `root` keys (`muzzle_root.rs`,
  `work/t-086/gen_rig3.py`), `flight::muzzle_point_for_thread`, per-tick ageing in `step_players`, `tests/muzzle_phase_golden.rs`, `tests::action_thread`.
- **Oracle:** `cargo test -p botzin-sim -- --include-ignored` PASS for everything of mine (144 lib tests, `muzzle_golden` unchanged at 0.045, `muzzle_phase_golden` 1 new);
  one failure outside this task: `move_delay_golden` (`the capture has no tick with a move`, T-082's new test and capture). `cargo test -p botzin-game-schema` PASS
  (fixture and schema regenerated for `action`, pinned counts `(234, 0)` unchanged). `cite-check` PASS (538 script citations). The oracle's (a) is **not met**: the
  phase origin is not recovered.
- **Output:** `GOLDEN_HASH_10000` `0x949f_c07d_0451_e83e` -> `0x88fb_284e_28e2_2afe` (state grew by `action`, hashed; every launch's muzzle now comes from the thread age
  instead of key 93; determinism and rollback assertions unchanged).
- **Learned (details `physics.md` "Flight, explosion and wind (T-086)"):** (1) the static `shotrifleroot` muzzle is recovered with no fit: 0.0007 units on both rifle shots and
  0.001 on `t-005-run3` shot 1 (that run sent `EquipItem`). (2) `bin:0x4a1bb0` returns when the sequence is unchanged, so `setNormalAnim` on a root bot does nothing,
  and the script call is not the thread's reset: predicting from the age since the call fails by 0.03 to 0.08. (3) The thread rate is `0.032 / 10.0333` per tick: six root shots over
  2400 ticks lie on one clock (slope 0.478388 against 0.478405 keys per tick, residual under 0.04 key), and an age fitted to shot 2 alone predicts shots 3 to 7 to 0.0012-0.0028
  units (per-shot best 0.0001-0.0007; the old constant was off by up to 0.04-0.08). (4) **Not recovered:** the tick at which the thread was last set to 0. It is 31 ticks after the
  `setNormalAnim` call, or one 313.5-tick loop before shot 1's placement, or about 29 ticks after the bot's `process_add` (a spawn landing); the capture cannot separate them,
  and a 0.28-key sub-tick offset is left. The sim counts from spawn and never resets, so its phase has the right rate and an unknown origin.
- **Next:** blocked at 3/3. A successor needs one capture that also reads `Player+0x8a8` (current action) and the root thread's position every tick (or breakpoints on `bin:0x4a4de0`
  and `bin:0x4a1bb0` logging the tick), around a spawn, a placement `setTransform` and a `setNormalAnim` from `shotrifleroot`; then the sim can reset `action.ticks` where the code does
  (landing and recovery end, `updateActionThread` `bin:0x4a1100`). The `weapon.cs:155` mapping note is unchanged (the muzzle point is still open).

## Blocked review: 2026-10-31, re-architect (Opus)

**Verdict: close T-086 with (a)'s phase origin split into T-101** (`docs/tasks/open/T-101-action-thread-origin.md`).
This narrows the scope; it does not loosen the oracle: (a)'s origin keeps a strong oracle in T-101 and stays
`HYPOTHESIS` until that passes.

- **Pass:** (b) shell deletion and `endTurn` (oracle review 2026-10-30); (c) explosion box yaw (attempt 2: writer chain
  `bin:0x4a5d90` -> `0x601050` -> `0x5face0` -> `m_matF_x_box3F_C` `0x5a7350`, bit-for-bit test over 2000 yaws);
  (d) wind re-roll (oracle review); mapping cleanup and `sim-core.md:55` (attempt 1, pinned `(234, 0)`).
- **(a) partly recovered, without a fitted constant:** the muzzle chain, the static `shotrifleroot` pose (0.0007 units),
  the action thread's rate `0.032 / 10.0333` per tick (five held-out launches at 0.0012 to 0.0028 units), and
  `setRootThread` (`bin:0x4a1bb0`) not resetting an unchanged sequence. **Moved to T-101:** the tick at which the
  thread was last set to 0, and whether a real match plays `root` or `shotrifleroot`.
- **Why it does not block the MVP.** Every peer runs the same deterministic sim, so the origin affects only parity
  with the original. The muzzle error is 0.04 to 0.08 units at worst (`physics.md` (a) item 4). A launch offset `d`
  moves the impact by at most `|d| / cos(theta)`, `theta` the angle between the final velocity and the impact normal.
  Over the 22 recorded shots (`work/traces/t-042-golden-1*`, `t-054-golden-2`, `t-072-golden-3`, `t-005-run3`;
  last `tick` velocity and `impact` normal of each) the gain is 1.0 to 6.1 on 20 shots (0.08 to 0.49 units at 0.08)
  and 20.4 and 23.5 on two grazing hits (`t-072-golden-3` shot 4, `t-005-run3` shot 4: up to 1.9 units). The cannon's
  `damageRadius` is 20 (`script:base/server/weapons/singlecannon.cs:88`). The golden flight and impact tests start
  from the recorded launch, so they are unaffected.
- **Not affected:** `move_delay_golden` failing is T-082's test and capture, not this task.
- **Orchestrator:** move this file to `docs/tasks/done/` and update `progress.md` (T-086 done with (a)'s origin split;
  T-101 open). Repoint the `script:base/server/weapon.cs:155` note in `packages/game-schema/mapping/game-rules.json`
  from "open under T-086 (a)" to "open under T-101", and change "idle-animation phase" there to "phase origin (the
  rate is recovered)". It already states the muzzle point honestly. Glossary terms are in `docs/mail/T-086.md`.

## Closed (2026-10-31, orchestrator)

Closed per the Blocked review: (b), (c), (d) and the mapping cleanup pass; (a)'s muzzle chain, equipped pose and
root-thread rate are recovered; the thread origin moved to T-101 (impact effect 0.08–0.49 units on 20 of 22 recorded
shots, up to 1.9 on two grazing hits; damage radius 20). The `weapon.cs:155` mapping note now points at T-101;
`cargo test -p botzin-game-schema` passes.
