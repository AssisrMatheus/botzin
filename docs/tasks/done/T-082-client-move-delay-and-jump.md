# T-082: Client move delay, teleport delay and jump

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the tick offset between a client `Move` and its effect, and the delay after a server-side
  `setTransform`, are settled from the decompiled code (`bin:` citations) and from a new golden trace whose recorder
  stamps move sequence numbers; (2) a frozen replay test (reviewed by a different agent, SHA-256 here before the
  capture) matches every sample at its expected tick (no tick-window search) within 0.5 units; (3) jump is either
  ported and replayed the same way, or shown from the code and datablocks to be absent from Botzin, with citations;
  (4) `cargo test -p botzin-sim -- --include-ignored` passes and `research/physics.md` drops the move-delay
  `HYPOTHESIS`.
- **Attempts:** 2/3
- **Depends on:** T-049 (done), T-005 (records the `Move` layout in its item (f)). One Proton launch at a time.

## Objective

Replace the fitted three-tick move delay in T-049's walk/fall replay with the original's rule, and settle jump.

## Done when

- [ ] Delay rules cited; `HYPOTHESIS` removed from `research/physics.md`
- [ ] Frozen replay matches at the expected tick
- [ ] Jump ported or shown absent

## Notes / evidence

T-049's oracle review (`docs/tasks/done/T-049-player-movement.md`, "Oracle review") found the drops offset by a fixed
shift, not frame jitter: only 2 of 98 and 1 of 114 samples match at the expected tick.

## Questions

1. **The frozen sequencing ends the capture before the player is controlled (attempt 1, FAIL; a frozen file is wrong, so I stopped).**
   `work/traces/t-082-run` has `scenario` checks 1 to 5 and 8 PASS and 6, 7, 9, 10, 11 FAIL with "no player was ever ticked with a move". Two defects, both in frozen files:
   - `work/t-082/actions/finish.txt` is `when after 40`, and `after` counts engine ticks since the **previous action** (`mvcapture.rs` `holds`, `previous`). The finish was tested at every
     server frame, so it held 40 ticks after action 2 (`t082Go`), which had not placed anything yet: the capture ended after 2 of 10 actions (`progress.txt` `next_action 3`).
   - `action-3.txt` waits for `places 1`, but the counter counts every `setTransform` of a server player, including the game's own spawn placement (`place` record 2328 at tick 47392,
     before action 2). The condition was already true; the walk would have started while the player was still locked.
   - In the 112 server ticks that were recorded, the connection's control object was `0x04296fb0`, not the player `0x04297c60`: the player was ticked with no move (`ptick ... null`), 91 moves
     went to the other object. The turn had not started (`t082Go` polls `isEventPending($Game::TurnSchedule) && !isEventPending($Game::StartSchedule)` every 250 ms), so this is the lobby
     phase, as T-049's setup was.
     Needed: a new freeze round with (a) a condition that holds only once the player is the control object (a `when controlled N` on `getmoves` whose control is a recorded player, or
     `moves N` counting consumed player moves) and a `finish` that needs `jumps 3`, or `jumps 2 after 40`; (b) `places` counting only placements after the first player tick, or `action-3` waiting for that new condition.
     Everything else held: see the Attempt log.

2. **The frozen replay's start state is wrong for this capture (attempt 2, FAIL; a frozen file is wrong, so I stopped, nothing in `packages/sim` changed).**
   `BOTZIN_T082_TRACE=work/traces/t-082-run2 cargo test -p botzin-sim --test move_delay_golden -- --include-ignored`: 420 ticks compared, `parses_a_capture` passes, `move_delay_replay` FAILS with
   10 mismatches, max position error 0.7122 and velocity 4.31, **all ten at server tick 220864, moves 5493..5502** (the first ten moved ticks, of a burst of 30). Cause: `replay_records` starts at the
   first `place` of the controlled player (`moves.txt` record 3467, the game's spawn placement, z 68.09) and replays only `ptick` records with a move. The original ticked that player 5415 more times with a
   `null` move before control began (`idle_gap` finding), so at the first moved tick it had fallen to rest at z 67.3838 (recorded entry, velocity about 1e-31); the replay is still at z 68.09 with velocity 0
   and falls over those ten ticks. The doc comment's assumption "a player locked at the spawn point is at rest" is false here (the spawn is 0.7 above the ground).
   - **It is not a sim defect.** A diagnostic copy of the frozen test (deleted afterwards, nothing kept in the repository) that starts at the first moved tick's recorded entry position and velocity compares
     all 420 ticks (3 teleports after the start, 3 taken jump ticks, burst of 30) with **max position error 0.0000 and velocity error 0.0000**. So the per-move ticks, the 0-tick teleport and the jump already
     match the original exactly; the 10 failures are the lead-in.
   - **Needed (a new review, not an edit by me):** either (a) start from the recorded entry state (position and velocity) of the first moved tick of the controlled player, keeping every comparison after it,
     or (b) also replay the preceding `null`-move ticks of that player from the first `place`. Option (a) is what the diagnostic did. The 0.5 tolerance and all other requirements stay.
   - Everything else held: frozen files unchanged (`sha256sum -c`), `verify` 11/11 PASS on `t-082-run2`.

## Freeze review (2026-10-31, re-architect, independent of the writer): FAIL, nothing frozen, no hashes

Reviewed `tooling/trace-capture/src/{moves,moverec,move_checks,mvcapture,moves_main}.rs`, `work/t-082/scenario.txt` and
`work/t-082/actions/`. `cargo test -p botzin-trace-capture` passes: 87 lib tests and 2 fixture tests (50 ignored). The
SHA-256 of every code, scenario and action file matches `docs/mail/orchestrator.md`. `tooling/index.md` has changed
since the mail, but docs are not frozen.

**Checked against `work/t-049/full.dis`, and correct:**

- `pushMove` `0x48d660`: the id is `[+0x508] + [+0x524]` (`0x48d665..0x48d681`), stored at `0x48d6d3`, with the send
  count zeroed at `0x48d6de`.
- `moveWritePacket` `0x48d270`: the skip rule at `0x48d290` (`>= 4`), keep one at `0x48d29f..0x48d2a7`, at most 30
  moves at `0x48d2ae`, first id `[+0x500] + skip` at `0x48d27f`/`0x48d2ac`. `packet()` matches all of it.
- `moveReadPacket` `0x48d480`: `0x48d57b` and `0x48d596` both hold the connection in `EBX`. The next and append rules
  (`0x48d4b2..0x48d575`, including the reset at `0x48d4c6`) equal `max(n0, p + count)`.
- `getMoveList` server branch `0x48d3f6..0x48d44a`: `n = min(size, credit)`, `credit -= n`, `setSize(n)`.
  `incMoveCredit` `0x48d1a0`: cap 30.
- `advanceObjects` `0x48de3c..0x48de9a`: a virtual `getMoveList` (`vtbl+0x7c`) and `processTick` (`vtbl+0xdc`) per move.
- `setTransform` `0x4a5d90`: the reads at `0x4a5da8..0x4a5db6`.
- The gate `0x4ad153..0x4ad171` (`EDI` move `+0x3d`, `EBP` player `+0x6d0`, thunk `0x40afba -> 0x4a1670`).
- `canJump` `0x4a1670`: `can_jump()` matches it, including the `fcompp; test ah,0x41; jp` rule (min <= energy, an
  unordered compare fails) and the unsigned `+0x88c < 8`.
- Every field is a raw read, and sequencing uses engine ticks.

**Required changes (each one needs a new freeze review):**

1. **The send cadence is not asserted, so item (1) is not decided.** The per-id offset is collect tick -> send ->
   next frame's `getMoveList`. `packet_model` asserts what a packet contains, but not when it is sent. It prints the
   rate and delay words and the `ctime` gaps as "not asserted". `ctime` is also the client `lastTime`, not the clock
   the gate uses. The gate is `NetConnection::checkPacketSend` `bin:0x5edbc0`:
   - `curTime` = `EAX` after the `call 0x402077` at `0x5edbc7`;
   - `delay` = `[0x90414c]` when `+0xf4` bit 0 is set (`0x5edbcc..0x5edbdd`);
   - send only if `force` (`[esp+0x18]` at `0x5edcad`) or `curTime >= [+0xfc] - [+0x134] + delay` (`0x5edcb4..0x5edcc8`);
   - credit `[+0x134] = curTime - ([+0xfc] + delay - [+0x134])`, capped at 1000 (`0x5edcce..0x5edce8`);
   - `windowFull` `0x5edd00`;
   - `[+0xfc] = curTime` (`0x5edd2e`).

   Add a record at `0x5edbcc` (`ESI` = connection, `EAX` = `curTime`, `+0xf4`, `+0xfc`, `+0x134`, the force byte) and
   another after the `windowFull` test. Assert all of the following:
   - a client `send` follows each check that passes, and only one that passes;
   - the credit update;
   - `delay == 1024 / clamp(rate, 8, 32)` (`bin:0x5ebba0..0x5ebc17`).

   The 8-packets/s cause then becomes an asserted rule, not a finding.

2. **The teleport delay is a `finding`; the oracle needs it asserted.** In `places`, derive the expected tick from the
   cited code and FAIL on a mismatch:
   - The `place` comes from a scheduled event in `Sim::advanceTime`, which runs after `serverProcess` (`bin:0x4966c0`,
     `0x4967cc` before `0x496897`). So no `getmoves` or `ptick` of the player may sit between the `place` and the next
     `frame` record.
   - The expected first tick is the tick of the first later `getmoves` of the player's connection where
     `min(queue, credit) >= 1`.
   - The first `ptick` after the `place` must be at exactly that tick and start at the placed position. Assert the
     delay as `expected tick - place tick`; the printed value may stay as well.
3. **Control object is not modelled: false FAIL, or an oracle edit after the capture.** Two pieces of code are
   missing from the model:
   - `incMoveCredit` zeroes the queue when `[conn+0x348] == 0` (`0x48d1bf..0x48d1c8`).
   - `getMoveList` runs for whatever object is the control object (`0x48de3c`, virtual call). A `Camera` consumes moves
     with no `ptick`.

   The breakpoints are armed from launch, before the player spawns. `queue_model` would then fail at the first
   `recv_in` after a zeroing, or at the first `getmoves` with no `ptick` after it. Read `+0x348` in `credit` and in
   `getmoves`, model the zeroing, and expect `n` `ptick` records only when the control object is the recorded player
   (zero player ticks otherwise). Add a defect test for each.

4. **Oracle (2) asks for the replay test to be frozen before the capture.** The plan writes the `packages/sim` replay
   after it. Before the capture, add the replay test under `packages/sim` (it may fail until the port lands). It must
   do all of the following:
   - read `moves.txt`;
   - start from a `place` state;
   - apply the consumed moves in `queue_model` order;
   - compare every `ptick` entry position and velocity at its recorded `stick` within 0.5;
   - replay at least one taken jump.

   Freeze it with these files in the next review.

**Recommended, not blocking.** Add a stop at `0x4ad153` (every move: trigger 2 byte, `+0x6d0`), so that a tick that
reaches the gate without a `jump_gate` FAILs. Today `jump_rule` checks gate -> trigger only, not the converse.
`packet_model` should also require `send` flags bit 0 set.

## Freeze review (round 2) (2026-10-31, re-architect, independent of the writer): PASS, frozen

`cargo test -p botzin-trace-capture` passes: 92 lib tests and 2 fixture tests (50 ignored). `cargo test -p botzin-sim
--test move_delay_golden` passes `parses_a_capture`; `move_delay_replay` is ignored until the capture exists. Every
hash below was recomputed and matches the round-2 mail.

**Round-1 required changes:**

1. **`send_gate` decides the send cadence.** The stops were checked in `work/t-049/full.dis`:
   - `0x5edbcc` is after `call 0x402077`: `EAX` = `curTime`, `ESI` = the connection, and the force byte is at
     `[esp+0x18]` (no push between there and `0x5edcad`).
   - `0x5edd0d` is after the `windowFull` test at `0x5edd00..0x5edd07`. `EBX` is still `curTime`, which
     `0x5edd2e` stores into `+0xfc`.

   The check asserts all of the following, and FAILs on each defect:
   - `delay == 1024 / rate` with `rate` in 8..32 (`0x5ebba0..0x5ebc17`);
   - the gate `force || cur >= last - credit + delay`;
   - the credit update capped at 1000 (unsigned, `0x5edcce..0x5edce8`), applied only without `force`;
   - `last` carried over only on a built packet;
   - exactly one `send` after a pass and none after a check that built no packet;
   - continuity of `last` and credit between checks.

   Server-side connections are filtered by `+0xf4` bit 0 in the recorder, and the check requires that bit.

2. **`places` asserts the expected tick.** It FAILs on any of the following:
   - a player `ptick`, or a `getmoves` with that control object, between the `place` and the next `frame`;
   - a first player tick that is not at the tick of the first later `getmoves` with control = the player and
     `min(queue, credit) >= 1`;
   - a start position that is not the placement.

   The delay is derived from those records, not printed only.

3. **The control object is modelled.** `credit` with `+0x348 == 0` zeroes the model queue (`0x48d1bf..0x48d1c8`).
   `getmoves` expects `n` player ticks only when the control object is a recorded player, and none otherwise
   (`0x48de3c`, virtual `getMoveList` and `processTick`). A tick of a player that is not the control object FAILs.
4. **The replay test is sound.**
   - `packages/sim/tests/move_delay_golden.rs` replays the controlled player's `ptick` records in file order, which
     `queue_model` has fixed as the consumption order. It runs one `tick_with` per move.
   - Before each tick it compares the recorded entry position and velocity within 0.5. There is no window and no
     skipped tick: every mismatch is counted.
   - It starts at the first `place`. Later `place` records are applied as position plus yaw 0 with the velocity
     unchanged (static: `0x4a5d90`).
   - It requires at least 200 ticks, two later teleports, and one taken jump.
   - The token indexes match the recorder's output: `ptick` move at token 17, trigger 2 at move token 11 = byte `+0x3d`
     (`evrec.rs` `move_tokens`).

**The `0x4ad153` stop is not needed for the jump item.** Oracle (3) is settled by three things together:

- `jump_rule`: each gate follows a trigger-2 tick, and `canJump` is re-derived from the raw words;
- `jumps_min 2`;
- the replay, which feeds trigger 2 to the sim and compares every following tick.

A jump the original took but the sim skips, or the reverse, shows as a mismatch, so a missing converse check cannot
hide one. The stop stays a recommendation.

**Residual risks, accepted.** A contradiction FAILs, and the worker records it for a new review:

- the `send_gate` continuity assumes one client connection and no other writer of `+0xfc`/`+0x134`;
- `packet_model` assumes immediate local delivery;
- `places` uses 1e-3 for the text round trip.

**Frozen files (SHA-256).** A change to any of them needs a new review. `tooling/index.md` and `work/t-082/notes.txt`
are documentation and are not frozen.

| File                                       | SHA-256                                                            |
| ------------------------------------------ | ------------------------------------------------------------------ |
| `tooling/trace-capture/src/moves.rs`       | `c31ce895f4048249fb1e42bba794f5776e75b95e05b508d4f6a844550668b4b6` |
| `tooling/trace-capture/src/moverec.rs`     | `d096e96d84b00f8ea7bb68a476f91ad0fffcbc8cfee5f1725a6fe82a312148a0` |
| `tooling/trace-capture/src/move_checks.rs` | `b78b5486bbc75c98c4236eb7d40997886f9f7c77411685b952a4f79b053e3364` |
| `tooling/trace-capture/src/mvcapture.rs`   | `6376e9ab3ce89488b1dc20b181f502632c22dd883156631503a338b248853f89` |
| `tooling/trace-capture/src/moves_main.rs`  | `6a4af2dbb30d3a1a700ad96d7588165e36e2ce3db09a8ca4f3141957e3084e89` |
| `tooling/trace-capture/src/lib.rs`         | `95427477dadc5f788504270aecb22d2badb91429495d26c264ed03303c869ff1` |
| `tooling/trace-capture/src/evrec.rs`       | `c721ec3d9516ace099683898e32c527e57b03684a1b1881214b621a31ec61c56` |
| `tooling/trace-capture/src/evcapture.rs`   | `5e7c9e88c8cf134d963e3ee3277b611e303f290e3ed2c641237e51638ced0018` |
| `tooling/trace-capture/Cargo.toml`         | `a8d9b98c47287bc682d239402f7c7cd8bd96563b9b68ee62513adabf169eaa45` |
| `work/t-082/scenario.txt`                  | `e319643bff5f56b7e69e44a02643d06d22869b95ce1890ea14c98fcd869d6aa1` |
| `work/t-082/run.sh`                        | `e9c6026cd730cc527b2cc4c28695db20765f737a650ff6f3e1be02bf5840cdf3` |
| `work/t-082/actions/action-1.txt`          | `354dd2381b4c207353d0f990bef83de294d87e6e512654051e151651e81e60b3` |
| `work/t-082/actions/action-2.txt`          | `552c600703f15f285d346aa415f9d8845844959b014a19b424a8bf834559bdaf` |
| `work/t-082/actions/action-3.txt`          | `881955e7cd3c69c1a3c3a5b00b4ab4a1a6b5c2cd447c251a15f950854998cf00` |
| `work/t-082/actions/action-4.txt`          | `886c304423e53526a4ef4e7ab11e8210c40fea8217199fbf9a8ead34f8d7e96a` |
| `work/t-082/actions/action-5.txt`          | `552c7d5c20e1898a4935bbab40d0edaf003c464a8c6fa8e4146dec306803994f` |
| `work/t-082/actions/action-6.txt`          | `1942dff8f4d59c061510f8f15319967667539121305e87e091c1f0f23048c029` |
| `work/t-082/actions/action-7.txt`          | `c09c5eab0750ea790ff1264e461d36db248b356fc1d4458654e7b44938e2c432` |
| `work/t-082/actions/action-8.txt`          | `d41ffb0d57ae3bbd39ebe76f0b8eee0bb0af568320637d03f124ef511f76308a` |
| `work/t-082/actions/action-9.txt`          | `2109b1fbc053c4cb9dca07626c0c011c8dae7957dcf011b31c8b0846fcec4ec9` |
| `work/t-082/actions/action-10.txt`         | `552c7d5c20e1898a4935bbab40d0edaf003c464a8c6fa8e4146dec306803994f` |
| `work/t-082/actions/finish.txt`            | `d93dfc142f4aec238f7575589fecc290c0ada57d27b2c57f0db2b3a24b417c6e` |
| `packages/sim/tests/move_delay_golden.rs`  | `7bf30e6cdaac4f4f856848005c18b3673b21f438a1e2ab02d17c3f44836dfb5a` |

## Freeze review (round 3) (2026-10-31, re-architect, independent of the writer): PASS, frozen

Reviewed attempt 2's changes for the three causes of attempt 1's failure (`docs/mail/orchestrator.md`, round 3).
`cargo test -p botzin-trace-capture` passes: 93 lib tests and 2 fixture tests (50 ignored). I ran `sha256sum -c` on
the round-2 table: 17 files match, and only the six files the mail lists differ.

**What changed, and why the checks keep their semantics.** No round-2 copy of the six files exists (the repository
has no commits), so I re-read the current text:

- `moverec.rs` changes only the `Progress` counters:
  - `moves` is incremented for a `ptick` whose move pointer is non-null;
  - `places` is incremented only once `moves >= 1`.

  Each record's values, its citation and the stop scripts are as I reviewed them in rounds 1 and 2. Every
  `place`/`ptick` is still pushed.

- `mvcapture.rs` adds `Cond::Moves` and `Cond::Actions`. The driver sets `state.actions = next_action - 1` before it
  tests `finish` and the next action. No record is written by these conditions.
- `move_checks.rs`, `moves.rs`, `moves_main.rs` and the replay test are unchanged (hashes), so no check changed.
- In `scenario.txt` the key lines are identical to round 2, and only comments changed.
- `action-2` gains `moves 1`, `action-3` gains `moves 1`, and `finish` is `actions 10 jumps 2 after 40`. Scripts and
  effects are unchanged.

**The causes are sound.**

- (a) `getMoveList` runs only for the control object (`bin:0x48de3c`), so a moved `ptick` is the right signal that
  the player is controlled.
- (b) `after` counts from the previous action, and `actions 10` now orders the finish after A10.
- (c) The spawn `place` (record 2328) came before the first `ptick` (2330) in `work/traces/t-082-run/moves.txt`, so
  it no longer satisfies A3's `places 1`. The `place` goal check of `verify` still matches goal positions, so a
  spawn could not have satisfied it.

**Remaining risk.** If the turn window ends before `finish` (15 s turn, about 8.6 s needed), control can move back to
the camera mid-run. `queue_model` and `places` then FAIL or show it rather than hide it.

**Frozen files (SHA-256), all 23.** A change to any of them needs a new review. `tooling/index.md` and
`work/t-082/notes.txt` are not frozen.

| File                                       | SHA-256                                                            |
| ------------------------------------------ | ------------------------------------------------------------------ |
| `tooling/trace-capture/src/moves.rs`       | `c31ce895f4048249fb1e42bba794f5776e75b95e05b508d4f6a844550668b4b6` |
| `tooling/trace-capture/src/moverec.rs`     | `f4e80f7dd883ef0d6b161c4ddfa16ff3208dab3b93ca7c2fe4c5725ea0053c86` |
| `tooling/trace-capture/src/move_checks.rs` | `b78b5486bbc75c98c4236eb7d40997886f9f7c77411685b952a4f79b053e3364` |
| `tooling/trace-capture/src/mvcapture.rs`   | `d5ce87fa39d07931a54303a9aea3a0ffda56d1cbad66fed7411a1340c35193ee` |
| `tooling/trace-capture/src/moves_main.rs`  | `6a4af2dbb30d3a1a700ad96d7588165e36e2ce3db09a8ca4f3141957e3084e89` |
| `tooling/trace-capture/src/lib.rs`         | `95427477dadc5f788504270aecb22d2badb91429495d26c264ed03303c869ff1` |
| `tooling/trace-capture/src/evrec.rs`       | `c721ec3d9516ace099683898e32c527e57b03684a1b1881214b621a31ec61c56` |
| `tooling/trace-capture/src/evcapture.rs`   | `5e7c9e88c8cf134d963e3ee3277b611e303f290e3ed2c641237e51638ced0018` |
| `tooling/trace-capture/Cargo.toml`         | `a8d9b98c47287bc682d239402f7c7cd8bd96563b9b68ee62513adabf169eaa45` |
| `work/t-082/scenario.txt`                  | `f1f0b3ff68d488105595d916ed299d17640ae7df9a5ecd60050810bb5b0f6eb5` |
| `work/t-082/run.sh`                        | `e9c6026cd730cc527b2cc4c28695db20765f737a650ff6f3e1be02bf5840cdf3` |
| `work/t-082/actions/action-1.txt`          | `354dd2381b4c207353d0f990bef83de294d87e6e512654051e151651e81e60b3` |
| `work/t-082/actions/action-2.txt`          | `21cc64355f4067014d0333acefef8df4c512f16c0945dbb3bd011b711c37a173` |
| `work/t-082/actions/action-3.txt`          | `22c09afccadd8f935a41051254317fdabcc0d75a8fa1d5e64460b45b6e5921dd` |
| `work/t-082/actions/action-4.txt`          | `886c304423e53526a4ef4e7ab11e8210c40fea8217199fbf9a8ead34f8d7e96a` |
| `work/t-082/actions/action-5.txt`          | `552c7d5c20e1898a4935bbab40d0edaf003c464a8c6fa8e4146dec306803994f` |
| `work/t-082/actions/action-6.txt`          | `1942dff8f4d59c061510f8f15319967667539121305e87e091c1f0f23048c029` |
| `work/t-082/actions/action-7.txt`          | `c09c5eab0750ea790ff1264e461d36db248b356fc1d4458654e7b44938e2c432` |
| `work/t-082/actions/action-8.txt`          | `d41ffb0d57ae3bbd39ebe76f0b8eee0bb0af568320637d03f124ef511f76308a` |
| `work/t-082/actions/action-9.txt`          | `2109b1fbc053c4cb9dca07626c0c011c8dae7957dcf011b31c8b0846fcec4ec9` |
| `work/t-082/actions/action-10.txt`         | `552c7d5c20e1898a4935bbab40d0edaf003c464a8c6fa8e4146dec306803994f` |
| `work/t-082/actions/finish.txt`            | `6ce1fadd0612c7eb7814d68eae7a379a0c029b84b49d0347885ad3ceef449dcc` |
| `packages/sim/tests/move_delay_golden.rs`  | `7bf30e6cdaac4f4f856848005c18b3673b21f438a1e2ab02d17c3f44836dfb5a` |

## Freeze review (round 4) (2026-10-31, re-architect, independent of the writer): PASS, replay re-frozen; oracle met

**Decision on Questions item 2: option (a), applied by the reviewer.** `move_delay_replay` now starts from the
recorded entry position and velocity of the controlled player's first tick with a move. The first `place` still sets
the heading.

Why (a) and not (b): the 5415 lead-in ticks run the `processTick(0)` branch of an object its client does not control
(`bin:0x48de9c`). That is not the move pipeline the oracle covers, and its settling was never an asserted item. The
start state is an initial condition read from the trace, not an expected output. The test still keeps:

- every comparison: all 420 moved ticks, position and velocity at the recorded tick, no window, tolerance 0.5;
- the requirements of at least 200 ticks, two later teleports and one taken jump.

The second change: the default trace directory is now `work/traces/t-082-run2`. Attempt 1's run has no controlled
player, so with the old default, Oracle (4)'s plain `--include-ignored` run failed.

**Results.**

- `BOTZIN_T082_TRACE=work/traces/t-082-run2 cargo test -p botzin-sim --test move_delay_golden -- --include-ignored`:
  2 passed. 420 ticks were compared with max position error 0.0000 and max velocity error 0.0000. That covers three
  teleports after the start, three taken jump ticks, and a largest burst of 30 moves at one server tick.
- `trace-moves verify work/traces/t-082-run2 --scenario work/t-082/scenario.txt`: PASS on all 11 checks.
- `cargo test -p botzin-sim -- --include-ignored`: every suite passes (144 lib tests plus the integration tests).
  `cargo clippy -p botzin-sim --tests -D warnings` and `cargo fmt --check` are clean.

**Oracle.**

- (1) Settled from code and asserted on the capture: the `send_gate`, `packet_model`, `queue_model` and `places`
  checks (teleport delay 0 ticks past the first later `getmoves` with a move).
- (2) The frozen replay matches every tick at its expected tick within 0.5.
- (3) Jump is present. `jump_rule` passes, and 3 jumps were taken and replayed exactly.
- (4) The sim suite passes, and `research/physics.md` no longer labels the move delay a `HYPOTHESIS`.

**PASS: T-082 can move to `done/`.** Before the move, the worker must:

- update the stale sentence at `research/physics.md:812`, which still says the frozen replay fails on its start;
- tick the Done-when boxes;
- run the task-completion line.

**Frozen file (round 4).** The 22 other files keep their round-3 hashes.

| File                                      | SHA-256                                                            |
| ----------------------------------------- | ------------------------------------------------------------------ |
| `packages/sim/tests/move_delay_golden.rs` | `c34ca5bc58cf8907c44d56127e7397ac3d73eb08714f35970b82bc2624bb1c47` |

## Attempt log

### Phase 1 (not an attempt): 2026-10-30, re-analyst, static only

- **Scope.** Static settlement of (1) move-to-effect latency, (2) delay after a server `setTransform`, (3) jump, plus a design (not built) for a
  recorder that stamps move ids. No launch; `packages/sim` and `tooling/trace-capture` untouched. Attempts stays 0/3.
- **Evidence base.** `work/unpacked/botzin.patch.exe` (sha256 `18a1eb2e...e46b`), `work/t-049/full.dis` read with `work/t-005/fn.sh`, `work/t-082/rd.py`
  (reads dump bytes by VA). Stock: `vendor/tge14/$HWNDPARENT/engine/game/{gameProcess,gameConnectionMoves,player,main}.cc`,
  `sim/{netConnection,netInterface}.cc`. No code copied. Details and the recorder design: `docs/mail/T-082.md`.
- **Result (1).** Every function on the path is stock; the cause of the "three-tick move delay" is stock queueing plus Botzin's packet rate:
  - Frame order `bin:0x4966c0` (`DemoGame::processTimeEvent`): `serverProcess` (`0x4967cc`, -> `advanceServerTime` `bin:0x48df70`), `processServer`
    (`0x49683a` -> `bin:0x5f4540`), `Sim::advanceTime` (`0x496897`; the sampler's events), `clientProcess` (`0x4968f7` -> `bin:0x48e100`), `processClient`
    (`0x496968` -> `bin:0x5f44e0`). The client tick loop is `collectMove` (`0x48e298`..; `bin:0x48d710`: `getNextMove` `0x48d000`, `pushMove` `0x48d660`),
    then `advanceObjects` (`0x48e2b6`), then `+= 0x20`.
  - Server `advanceObjects` (`bin:0x48dd60`, `0x48de3c..0x48de9a`): an object whose controlling client controls it is ticked once per queued move
    (`getMoveList` `bin:0x48d3b0`: `n = min(queue, mMoveCredit +0x50c)`), **and not at all when the queue is empty** (the `processTick(0)` branch is skipped).
    The credit is refilled by the elapsed tick count after the server ticks (`advanceServerTime` `bin:0x48df70`, call `0x48e062`) and capped at 30 (`bin:0x48d1a0`).
  - A packet leaves the client only when `now >= lastSend + delay - credit` (`bin:0x5edbc0`, `delay = [0x90414c]` for a connection to the server);
    `delay = 1024 / rate` (`bin:0x5ebba0`, rate clamped to 8..32). Botzin's `$pref::Net::PacketRateToServer` is `"8"` in the game's `base/prefs.cs`
    (`work/t-072/game/base/prefs.cs:35`, the file the T-049 capture ran with) and the dump's data holds rate 8 and delay 128 (`bin:0x904148`, `0x90414c`):
    **one packet per 128 ms = 4 ticks** (stock 32/32). The offline game is a local connection (`script:base/main.cs:426 hostGame`, `:446 joinGame("local")`,
    `connectLocal`), so a sent packet is read by the server at once (stock `NetConnection::sendPacket` local short-circuit) and consumed by the next frame's
    `serverProcess`. `Player::processTick` then applies the move inside the same tick (`updateMove` then `updatePos`, `bin:0x4b0120`).
  - So a move collected at client tick c reaches the server Player at the first server tick of the frame after the next packet send: latency = 1 frame plus
    0..4 ticks of batching, a function of frame times, not a constant. `HYPOTHESIS` (not yet shown by a capture): this, with the player ticking in bursts of
    up to four moves, is what the fit read as "three ticks" and as the fixed phase in the drops.
- **Result (2).** `Player::setTransform` (`bin:0x4a5d90`, vtable slot `+0x74`, reached from the console method `bin:0x5fdaa0 -> 0x5fb8c0 -> [vtbl+0x74]`) is stock:
  yaw from the matrix, `setPosition` (`bin:0x40d436`), `setMaskBits(0x4000040)` (`MoveMask | NoWarpMask`). Immediate on the server, velocity untouched, no
  interpolation (the warp offsets are ghost-side). The only "delay" is that the controlled player does not tick until the next move batch arrives.
- **Result (3).** Jump exists. `space` and joystick `button0` call `jump()` -> `$mvTriggerCount2++` (`script:base/client/default.bind.cs:206`, `:584`, `:561`;
  remappable `$Str::KeyJump` `:651`) -> `Move.trigger[2]` (`bin:0x48d0e0` loop) -> `Player::updateMove` jump block (near `bin:0x4ad14f`, decompilation `work/t-049/update-move.c.txt:272`: `trigger[2]`, `canJump`
  `bin:0x4a1670`). Datablocks: `DefaultShape` `jumpForce = 8.3 * 80`, `jumpEnergyDrain 0`, `minJumpEnergy 0`, `jumpDelay 15`, `jumpSurfaceAngle 80`,
  `minJumpSpeed 20`, `maxJumpSpeed 30` (`script:base/server/player.cs:615-618, 650-653`); `BotG201Shape` overrides `jumpForce = 8.3 * 90` (`:849`),
  `BotG202Shape` `8.3 * 80` (`:864`). No script reads or overrides jump; `disableMove` clears all six triggers (T-005 phase 1 (c)). So jump is ported
  (T-049) but never captured: this task must capture it, not declare it absent.
- **Next (attempt 1).** Build the id-stamping recorder below, capture one Proton run (walk, jump, two `setTransform` drops, with `PacketRateToServer` read), freeze
  the replay test with a reviewer, then port the queue.

### Attempt 1 preparation (not an attempt): 2026-10-30, re-analyst, tooling and scenario only

- **Scope.** The recorder, checks and scenario of phase 1's design; no launch, `packages/sim` untouched. `Attempts` stays 0/3 until the capture turn.
- **Built.** `tooling/trace-capture`: third binary `trace-moves` (`src/moves.rs`, `moverec.rs`, `move_checks.rs`, `mvcapture.rs`, `moves_main.rs`; `evrec.rs` and `evcapture.rs`
  only gained `pub(crate)` on helpers; the frozen T-005 files are unchanged). Scenario and actions: `work/t-082/scenario.txt`, `work/t-082/actions/`, launcher `work/t-082/run.sh`
  (not run). SHA-256 of every file: `docs/mail/orchestrator.md`, "records ready for freeze review". Design, corrections to phase 1 and the reviewer's checklist: `docs/mail/T-082.md`.
- **Evidence for the corrections** (static, `work/t-049/full.dis`): `moveReadPacket` returns `bin:0x48d58d`/`0x48d5a8` do not hold the connection (stops moved to `0x48d57b`/`0x48d596`);
  `getMoveList` sets the queue size to `n` (`bin:0x48d44a`), dropping moves beyond the credit; `pushMove` has three call sites (`0x48702b`, `0x48aec7`, `0x48d772`); `incMoveCredit` is
  `bin:0x48d1a0`, cap 30, zeroing the queue without a control object. New `HYPOTHESIS` entries, to be shown by the capture: immediate local delivery (`send` then `recv_in`, `recv`), and
  `[+0x500]` equal to the id of the queue front on the client.
- **Tests.** `cargo test -p botzin-trace-capture`: 87 lib tests (a synthetic good run, one defect per rule, the recorder against canned stop output, the grammar, the action files and the
  scenario file) and 2 fixture tests pass; clippy on host and wasm32 and `cargo doc -D warnings` are clean.
- **Next.** Independent freeze review of the files above, then one Proton launch (`work/t-082/run.sh work/traces/t-082-run`), `trace-moves verify` with the scenario, then the sim port.

### Attempt 1 preparation, round 2 (not an attempt): 2026-10-31, re-analyst, after the freeze review FAIL

- **Scope.** The four required changes; no launch, `Attempts` stays 0/3. Changed: `tooling/trace-capture/src/{moves,moverec,move_checks,moves_main}.rs`, `tooling/index.md`,
  `work/t-082/scenario.txt` (adds `send_gate yes`); new `packages/sim/tests/move_delay_golden.rs` (no other sim file touched). SHA-256: `docs/mail/orchestrator.md`, "records ready for freeze review (round 2)".
- **Evidence.** `checkPacketSend` `bin:0x5edbc0..0x5edd2e` and `0x5ebba0..0x5ebc17` (gate, credit cap 1000, `delay = 1024 / clamp(rate, 8, 32)`); `incMoveCredit` `0x48d1bf..0x48d1c8`
  (zeroing without a control object); `advanceObjects` `0x48de3c` (control object `+0x348`).
- **Tests.** `cargo test -p botzin-trace-capture`: 92 lib tests (defect tests for the gate, the expected tick, the camera control and the zeroing) and 2 fixture tests pass;
  `cargo test -p botzin-sim --test move_delay_golden`: parser test passes, the replay is `#[ignore]` until the capture; clippy host and wasm32 clean; the completion line passes.
- **Next.** Independent freeze review (round 2), then one launch of `work/t-082/run.sh work/traces/t-082-run`, `trace-moves verify --scenario work/t-082/scenario.txt`, the ignored replay with `--include-ignored`.

### Attempt 1: 2026-10-31, re-analyst, one Proton launch: FAIL (frozen sequencing; Questions item 1)

- **Frozen files.** All 23 SHA-256 of the round-2 table were recomputed before the launch and after it (`sha256sum -c`): unchanged.
- **Run.** `work/t-082/run.sh work/traces/t-082-run` (Xvfb :96, port 33582, GE-Proton10-34, `work/t-082/game` copied from `work/t-005/game`, exe `18a1eb2e...e46b`), started only when
  `pgrep` showed no `umu-run`, `winedbg` or `wineserver`. `exit 0`, no leftover processes. Provenance (`run.txt`): **two memory writes**, both `Con::evaluate` script buffers
  (`0x01d46830` action 1: the function definitions and the `T082PREF` echo; `0x01d44080` action 2: `t082Go`), no code patch, no other write; `prefs_file present bf2fe7ad...97d37`. Console: `T082PREF rate=8 toClient=8 packetSize=300 prefs.cs=1`.
  `moves.txt` sha256 `924c155cafc1ad2c44aece4fe4facd5e728537450b7818e650244a72bfeaac6e`, `run.txt` `9ab2959c01f831db44734562ca4aa4c8d39dc8f40ff566015cba67f775f1ac01`.
- **`trace-moves verify` (frozen scenario).** PASS: syntax, provenance, client_cadence (560 moves, ids consecutive, queue depth at most 35), packet_model (38 packets delivered at once,
  554 moves appended, at most 30 per packet), queue_model (91 moves taken by a control object that is not a player, 0 dropped, 108 empty-queue ticks), send_gate (38 checks, 38 packets built,
  delay 128 = 1024 / 8 asserted at every check). FAIL: idle_gap, move_integrity, jump_rule, places, goals (all "no tick with a move": the player was never the control object).
- **Settled by this run (asserted, not fitted).** The 8 packets per second is the engine's own gate: `delay = 1024 / clamp(rate)` with rate 8, `last - credit + delay` gate, every packet `moveWritePacket`
  after exactly one passing check; the local connection delivers each packet at once (`send`, `recv_in`, `recv` adjacent in all 38 cases); the server queue and credit follow the model on every
  tick. Packet gaps were 317..1024 ms because the frames under gdb are long; the batch shape is therefore capture-specific, the rule is not.
- **Not settled.** Move-to-tick offset for the player, the teleport delay (`places`), jump: all need a capture where the player is controlled.
- **Not done (blocked on the new freeze).** `cargo test -p botzin-sim --test move_delay_golden -- --include-ignored` was not run (no player ticks to replay); the sim port waits for the new capture and for T-086
  (Attempts 2/3 at this time); `research/physics.md` keeps the move-delay `HYPOTHESIS`, with a pointer to this entry.

### Attempt 2 preparation (counts as attempt 2/3): 2026-10-31, re-analyst, fixes for the three causes in Questions item 1; no launch

- **Scope.** `tooling/trace-capture/src/{moverec,mvcapture}.rs`, `work/t-082/scenario.txt` (comments only), `work/t-082/actions/{action-2,action-3,finish}.txt`. Nothing else changed (`sha256sum -c` on the round-2 table: only these six differ).
- **Fixes.** (a) condition `moves N` (a server player tick with a move: the player is the control object, `bin:0x48de3c`); `action-2` is `when moves 1 after 5`, `action-3` `when moves 1 places 1 after 40`. (b) condition `actions N`; `finish.txt` is `when actions 10 jumps 2 after 40`. (c) `Progress.places` counts `place` records only after the first player tick with a move (the spawn `place` at record 2328 came before the first `ptick`, record 2330); every `place` is still recorded.
- **Evidence.** `work/traces/t-082-run/moves.txt` (`place` 2328 < `ptick` 2330, all `ptick` of the player `null`, `getmoves` control `0x04296fb0`); `work/scripts/decompiled/base/server/game.cs:195-235` (`nextTurn`: `lockPlayers(1)`, `controlPlayer`, `StartSchedule` 2 s), `:1052` (`setControlObject`), `:526` (camera), `gamelobby.cs:27,163` (turn time 15 s).
- **Tests.** `cargo test -p botzin-trace-capture`: 93 lib and 2 fixture tests pass; clippy `-D warnings` clean. Hashes: `docs/mail/orchestrator.md`, round 3.
- **Next.** Independent freeze review (round 3) and the hashes here; only then one launch of `work/t-082/run.sh work/traces/t-082-run`. A third failure would move the task to `blocked/`.

### Attempt 2: 2026-10-31, re-analyst, one Proton launch: capture PASS, sim replay and port not run (`packages/sim` does not compile)

- **Frozen files.** All 23 SHA-256 of the round-3 table checked before the launch, after it and at the end (`sha256sum -c`): unchanged.
- **Run.** `work/t-082/run.sh work/traces/t-082-run2`, started when `pgrep` showed no `umu-run`, `winedbg` or `wineserver` (T-086's capture had to end first). `exit 0`, all 10 actions ran
  (`progress.txt` `next_action 11`, `moves 420`, `places 3`, `jumps 3`, 22065 records, 2747 frames). Provenance (`run.txt`): **ten memory writes**, all `Con::evaluate` script buffers (`0x01d46830`
  once, `0x01d44080` nine times, raw ticks 221888..233152), no code patch, no other write; `prefs_file present bf2fe7ad...97d37`. `moves.txt` sha256 `5a9251ff...cbade1`, `run.txt` `18fcc215...895f`.
- **`trace-moves verify work/traces/t-082-run2 --scenario work/t-082/scenario.txt`: PASS on all 11 checks** (syntax, provenance, client_cadence, packet_model, queue_model, idle_gap, move_integrity,
  send_gate, jump_rule, places, goals). Settled and asserted: send gate (`delay` 128 = 1024 / 8 at 262 of 262 checks), immediate local delivery, `min(queue, credit)` moves per tick (420 player ticks),
  teleport delay 0 ticks (3 placements, first later `getmoves` with a move), jump (3 taken, 71 denied, `canJump` re-derived). Oracle (1) and the jump half of (3) are met by the capture.
- **Not done.** `BOTZIN_T082_TRACE=work/traces/t-082-run2 cargo test -p botzin-sim --test move_delay_golden -- --include-ignored` did not run: `cargo` fails to compile `botzin-sim`
  (`packages/sim/src/respawn.rs:75` missing field `action` in `BotState`, from T-086's edit of `packages/game-schema/src/state.rs` at 00:36; checked twice, 60 s apart). T-086's log has no attempt-3
  entry yet, so I did not touch `packages/sim`. Oracle (2) and (4) are open; so are the port of the queue, the teleport rule and jump into `packages/sim`, and the task-completion line.
- **`research/physics.md`.** The three-tick `HYPOTHESIS` is replaced by the asserted pipeline rules (T-049 section), with the pending replay stated.
- **Next (attempt 2 continues; Attempts stays 2/3).** When T-086's sim edits are done and `botzin-sim` compiles: run the replay on `work/traces/t-082-run2`; port the move consumption (per tick,
  credit capped at 30, queue zeroed with no control object), the placement and the jump so the replay passes at every recorded tick within 0.5; then the completion line, `done/`, glossary.

### Attempt 2, continued: 2026-10-31, re-analyst, replay on `t-082-run2`: FAIL on a frozen start state (Questions item 2)

- **Run.** `BOTZIN_T082_TRACE=work/traces/t-082-run2 cargo test -p botzin-sim --test move_delay_golden -- --include-ignored` (after T-086's sim edits, `botzin-sim` compiles): 420 ticks, 10 mismatches,
  all at server tick 220864 (moves 5493..5502); position error 0.7122 max, velocity 4.31.
- **Diagnosis.** The replay starts at the spawn `place` (record 3467, z 68.09) and skips 5415 null-move ticks in which the original settled to z 67.3838. A throwaway copy of the test starting at the first
  moved tick's recorded state gives 420 of 420 ticks at error 0.0000 (position and velocity), three teleports, three taken jumps. So the sim's one-tick-per-move, immediate `setTransform` and jump already match.
- **Not done.** No sim port (there is nothing the replay needs from the sim; the queue/credit model lives in the capture's `queue_model`, and a netcode queue module has no oracle until the replay is fixed),
  no `done/`, no completion-line pass claimed for the task. The frozen test was not edited. Frozen files: `sha256sum -c` clean at the end.
- **Next.** Reviewer decision on Questions item 2 (a new freeze round for `move_delay_golden.rs`), then rerun; if it passes, port the queue/credit model if the review wants it in `packages/sim`, close T-082.

## Closed (2026-10-31, orchestrator)

PASS on re-run: `move_delay_golden` (round-4 frozen) passes on `work/traces/t-082-run2` (420 ticks, error 0.0000, three
teleports, three jumps); all `botzin-sim` suites pass; `cite-check` PASS. `trace-moves verify` 11/11 per the freeze
reviewer. Settled: client sends every 1024/8 = 128 ms, the server consumes `min(queue, credit)` moves per tick, teleport
has no delay, jump exists (`canJump` `bin:0x4a1670`). `docs/research/physics.md` updated by the orchestrator (stale
"needs a new review" sentence). The repo-wide lint failures at closing are in `apps/game` (T-095/T-099 in progress).
