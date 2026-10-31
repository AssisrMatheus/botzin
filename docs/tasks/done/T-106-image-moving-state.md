# T-106: Weapon image `Moving` state in the sim and renderer

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the SingleCannon image's transitions into and out of `Moving` (and any other state the
  original reaches while the bot moves) are cited from `singlecannon.cs` and the engine's image state machine
  (`bin:`), and `packages/sim` enters them on the same ticks as a recorded walk (an existing trace with image-state
  records, e.g. `work/traces/t-005-run3` or `t-081-run2`, or one new capture); (2) the renderer hides or shows the weapon
  in each state as the original does (T-028 found the original draws no weapon in `Moving`), with a test; (3)
  `cargo test -p botzin-sim -- --include-ignored`, `pnpm --filter @botzin/game test` and `test:e2e` pass.
- **Attempts:** 1/3
- **Depends on:** T-028 (renderer files), T-005 (image state records).

## Objective

T-028 attempt 2 found the original draws no weapon while the bot moves (`Moving` image state) and the port does, because
the sim never enters `Moving`.

## Done when

- [ ] Moving transitions cited and ported; weapon visibility per state matches; tests pass

## Notes / evidence

`docs/tasks/open/T-028-bot12-visual-parity.md` (attempt 2), `docs/research/bot-weapon-rendering.md`.

## Questions

## Attempt log

### Attempt 1: 2026-10-31, re-analyst (Sonnet), sim rules, replay, renderer

- **Tried:** (1) Read the engine, static (`bin:`, REA/Ghidra and `objdump` of `work/unpacked/botzin.patch.exe`; stock `shapeImage.cc` first, which has no moving
  step): the datablock fields `stateTransitionOnMoving` (`+0x4a4`) and `stateTransitionOnIdle` (`+0x520`), their state-record slots (`bin:0x4d2502`, `bin:0x4d24f1`),
  the check order in `updateImageState` and `setImageState` (ammo, target, wet, moving, trigger, timeout), the setter `setImageMovingState` `bin:0x4d1e10`, and its
  three callers: `setActionThread` `bin:0x4a4f52..0x4a4f74` (start/stop callbacks `bin:0x4a2df0`/`bin:0x4a2e60`), the jump launch `bin:0x4ad348`, and the idle
  countdown in `Player::processTick` `bin:0x4b0712..0x4b0746` (`Player+0x82c`, 4 updates). Written up in `docs/research/sim-core.md` (g). (2) Ported: `ImageStateName::Moving`,
  `ImageState.moving`, `ActionPlayback.{idleCountdown, pendingMoving}` (game-schema, fixture, schemas), `action.rs` (edges in `set_action`, `start_moving`, `tick_idle`,
  `apply_moving`), `image.rs` (`Flags`, `flag_transition` with the engine's order, `advance_image`, charge copy only on entering `StartFire`), `player_move.rs`, `player_physics.rs`.
  (3) Replay `packages/sim/tests/image_moving_golden.rs` over `work/t-101/capture2` (no launch; `t-005-run3` has the `image_state` records but no per-tick action samples,
  `t-081-run2`/`t-082-run2` have no image records). (4) Renderer: `weaponVisible` (`image-animation.ts`), applied in `bot-animator.ts`; `Moving` plays `Deactivate`.
  (5) Unit tests `src/tests/image_moving.rs`; renderer tests `image-animation.test.ts`, `image-animation.visibility.test.ts`.
- **Oracle:** (1) `cargo test -p botzin-sim --test image_moving_golden -- --ignored`: PASS, 4660 image ticks, 3 stays, 44 `Moving` ticks, every tick's final state equal; the
  countdown values 3 and 5 FAIL on the first stay (tick 236544), so 4 is pinned. (2) `bun test src/renderer/image-animation` PASS (13). (3) `BOTZIN_T081_TRACE=work/traces/t-081-run2
cargo test -p botzin-sim -- --include-ignored` PASS, `pnpm --filter @botzin/game test` 188 pass, `pnpm lint`, `format:check`, `typecheck`, `test` PASS; `test:e2e` **FAIL** (103 ok, 2 FAIL; log `work/t-106/e2e.log`): (a) `[dev] animation: the image thread selects the original stateSequence of each state ...`: `apps/game/e2e/animation.ts` `STATE_SEQUENCE` lists only activate, fire, noAmmo, reload ("the image states the simulation enters"), and the simulation now enters `moving`, whose sequence is `Deactivate` (`singlecannon.cs:291`); the one wrong observation is `imageState moving, imageSequence Deactivate, imageClip deactivate`, which is right. The one-line fix is `moving: 'deactivate'` in that table; I did not make it (the file is outside my paths and is part of the oracle). (b) `[dev] audio: console and page errors are empty`: `InvalidStateError: AudioContext closed before a pending resume() could complete` next to `[vite] hot updated: /src/shell/Game.tsx`, i.e. a file under `apps/game/src/shell` changed while the run was on (another agent's edit); not from this change, needs a rerun.
- **GOLDEN_HASH_10000:** `0xb412_121f_48e3_0701` -> `0xe592_d88a_0c8e_9601`. Cause: three new hashed state fields. The same hash results with `apply_moving` disabled, so the scripted match (no moving bot) did not change.
  The ballistic 10 000-tick test also changed: it runs on `FlatWorld`, where a pushed bot never slows; with the engine's rule it stays `Moving` and stops shooting (2 explosions, not 10), so its
  content turns the explosion impulse off (`sync.rs`, comment).
- **Learned:** the flag is Botzin's addition to the stock image machine; it is set by the action thread's edges, not by velocity; the idle clear takes exactly 4 updates plus the image's next tick.
  The renderer rule (no weapon in `Moving`) is T-028's observation; the binary's `renderMountedImage` and the weapon's `Deactivate` sequence do not explain it (`HYPOTHESIS`, `bot-weapon-rendering.md`).
- **Not done:** the jump launch's start callback and a `Moving` entry from a state other than `Ready` are in no trace; the draw-time mechanism is unread; outside my paths: glossary, `progress.md`, handoff, moving this task to `done/`
  (see `docs/mail/T-106.md`).

## Review

### 2026-10-31, re-architect (independent; wrote none of attempt 1)

**Verdict: PASS. Close once `test:e2e` is green on an idle machine** (no code change needed; see (3)).

1. **Countdown 4 is cited.** `bin:0x4a2e60` is `mov dword [ecx+0x82c], 4` (`c7 81 2c 08 00 00 04`), the stop callback;
   `bin:0x4b0712..0x4b0725` decrements `+0x82c` and, on reaching 0 with `+0x6f4 == 0`, calls `setImageMovingState`
   (thunk `0x40341d`) for slots 0 and 1. The replay (`tests/image_moving_golden.rs`, `work/t-101/capture2`) confirms the
   constant; it did not choose it. The state edges match `singlecannon.cs:263-309` (`stateTransitionOnMoving` from
   Activate, Ready, Power, NoAmmo, DryFire, StartFire; `Moving` -> `stateTransitionOnIdle` -> Activate).
2. **The `sync.rs` impulse-0 change is a legitimate fixture adjustment.** `FlatWorld` has no collision model
   (`collision_polygons` returns `None`), so `step_body` (`player_move.rs:261`) leaves the body untouched by design
   (`world.rs` trait doc): the push sets a velocity that is never integrated or damped, while `action::pick` still
   runs on it. That only affects worlds with no collision model. The real worlds step `update_move`, where
   `run_acceleration` brings a bot on the ground toward its move. The test checks that the stepper keeps no hidden
   state under rollback, and damage, kills and 10 explosions still exercise that. The push is covered elsewhere
   (`flight.rs`/`damage.rs`). `GOLDEN_HASH_10000` re-pin: accepted, because the worker shows the hash is the same
   with `apply_moving` disabled (new hashed fields only). Follow-up, not blocking: a rollback run with the push on
   over a world that has collision (`TerrainWorld`) would restore that coverage.
3. **`moving -> Deactivate` is evidenced** by `singlecannon.cs:291` `stateSequence["7"] = "Deactivate"` (state 7 is
   `Moving`). The reviewer added `moving: 'deactivate'` to `STATE_SEQUENCE` in `apps/game/e2e/animation.ts`.
   `pnpm --filter @botzin/game test:e2e`, run twice (`work/t-106/e2e-review.log`, `e2e-review2.log`): every
   animation and audio check is `ok` (the image-thread check now passes; the audio flake did not recur). The only
   failure in the second run is `match: real time drives the fixed 32 ms loop`, at `fed >= elapsed * 0.5`
   (1767 ms fed in 4098 ms). The load average was 37-40, so frames exceed the per-frame cap. This is frame pacing
   in `apps/game/e2e/match.ts:362` and T-106 does not touch it. The first run also had `fps 0` in the Performance
   panel for the same reason. Rerun on an idle machine before moving the task to `done/`.
4. **The snapshot change agrees with ADR 0011.** `Moving` is appended as code 9 after `DryFire`. That matches the
   declaration order of `ImageStateName` (`game-schema/src/state.rs:458`), `layout::IMAGE_STATES` and the TS
   `IMAGE_STATES` (`snapshot.ts:37-47`). Codes 0-8 keep their values, and the record, stride (64) and offset 11 do
   not change. ADR 0011 (Review of T-050, "Image states") says: "adding `Deactivate` and `Moving` ... extends the
   enum and `layout::IMAGE_STATES`, not the record". The ADR needs no supersession, and the layout stays v3.

Still `HYPOTHESIS`, as the worker labelled it: the claim that no weapon is drawn in `Moving` (T-028's frame; the
draw mechanism is unread), the jump-launch start callback, and entering `Moving` from a state other than `Ready`.

## Closed (2026-10-31, orchestrator)

PASS on re-run on a quiet host: `test:e2e` `PASS game e2e` (with the reviewer's `moving: 'deactivate'` line), all
`botzin-sim` suites pass (`--include-ignored`, T-081 trace override). Review PASS for the countdown citation, the sync
test change and snapshot code 9. Coverage gap noted by the reviewer (rollback with the explosion push on, on
`TerrainWorld`) is T-111.
