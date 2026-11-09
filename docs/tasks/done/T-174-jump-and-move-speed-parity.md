# T-174: Validate the bot's jump physics, jump speed and movement speed against the original

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. **The rules, cited:** the `Player` datablock values Bot01 uses (run force, max forward, backward and side speed,
     drag, jump force, jump energy, jump delay, gravity, air control, mass and any other value the move update reads)
     are read from the scripts and the binary's defaults, and the move update's ground, air and jump paths are read
     from the binary (`Player::updateMove` and its callees, the jump launch at `bin:0x4ad348`, the paths T-049 and
     T-082 cite), all cited in `docs/research/physics.md` "Player movement". Every place the port's `player_move.rs`
     or `player_physics.rs` differs from that code is listed.
  2. **Parity tests from the code:** headless Rust tests drive the port's sim with fixed inputs and check values
     exact against the cited rule, deterministic: top speed and the ticks to reach it on flat ground forward,
     backward and sideways; a standing jump and a running jump (launch velocity, apex height and tick, air time,
     landing tick and position); the jump delay and repeat rule while the key is held. **Jump speed (owner,
     2026-11-08)** is checked on its own, not only through the end points: the vertical speed of every tick from
     launch to landing (rise, apex, fall, any terminal speed), the horizontal speed carried into the air from a run
     and how air control and drag change it per tick, and the speed on landing (any landing slowdown or delay before
     the bot moves again).
  3. **Measured on the original:** one capture of the running original (memory reads of the bot's position and
     velocity per tick, `tooling/trace-capture` or debugger reads, under `flock work/.proton.lock`, muted) through a
     walk, a standing jump and a running jump, and the port's same inputs agree with it: positions within 0.05 world
     units and velocities (vertical and horizontal) within 1% per tick, and the same landing tick. The jump path, a `HYPOTHESIS` in `docs/research/sim-core.md` (around
     line 225) because no trace covered it, is settled.
  4. **Generic code, per-bot values (owner, 2026-11-08):** the movement and jump physics are one generic
     implementation (as the engine's `Player`), and every bot-specific value comes from that bot's datablock (its
     `PlayerData` fields), never a constant in the code. Today `player_move.rs` hard-codes `RUN_SURFACE_ANGLE` (60)
     and `JUMP_SURFACE_ANGLE` (80), which are `PlayerData` fields; these and every other per-bot value move into a
     datablock struct that each bot carries, with Bot01's values loaded from its datablock (cited). True engine
     constants stay as constants, each with its citation. A test runs the same physics with two different datablocks
     and shows the values, not the code, change the result.
  5. Any mismatch is fixed in the sim from the cited rule (not fitted). `test:e2e`, `test:classic` 10/10,
     `test:e2e:mvp` 7/7 and the completion line pass.
- **Attempts:** 1/3
- **Depends on:** T-049, T-082; T-170 and T-173 (all write `packages/sim`; start after T-170 is committed and do not
  run beside T-173)

## Objective

The owner reports (2026-11-08) that the bot's jump physics, jump speed and movement speed do not match the original; validate
every value and path from the original's code and fix the port where it differs.

## Done when

- [x] Oracle item 1
- [x] Oracle item 2
- [x] Oracle item 3
- [x] Oracle item 4
- [x] Oracle item 5

## Notes / evidence

- Prior work: T-049 (movement, replayed against push sequences), T-081 (collision), T-082 (move delay and jump).
  `docs/research/sim-core.md` says the jump path was not in either trace.

## Questions

## Attempt log

### Attempt 1 (2026-11-09, re-analyst)

- **Item 1.** Re-read `work/t-049/update-move.c.txt` (`bin:0x4ac670`) against `player_physics.rs`: no numeric or order difference; the datablock values and the path list are in
  `docs/research/physics.md` "Player movement, jump and speed against the original (T-174)". Constants checked in the exe: 0.25 and 0.75 doubles (`bin:0x7252b0`, `0x722ea8`), the
  standing-jump threshold 0.5 float (`bin:0x71c89c`). Differences listed there are inert in `world_1` (gravity mod, buoyancy, energy, second head pitch).
- **Item 4.** `ArmorDef` gained 16 `PlayerData` fields (look limits, surface angles, step height, jump speeds, speed caps and resistance, jump delay, recover delay and run-force scale);
  `content-import` reads them from the bot's datablock chain, fixture and schema regenerated; `player_move.rs`, `player_physics.rs` and `player_sweep.rs` use them. Only engine constants remain.
  The 268 existing sim lib tests pass unchanged (no behaviour change).
- **Item 2.** `packages/sim/src/tests/movement/jump_speed.rs`: 6 tests (top speed and ticks 4/2/2, standing jump per tick with apex tick 13 and landing tick 26, running jump with
  no air control, delay and held-key repeat at 16 ticks, two datablocks, terminal fall speed -66.03). `cargo test -p botzin-sim --lib jump_speed`: 6 passed.
- **Item 3.** Two Proton launches (`work/t-174/provenance.md`); `cargo test -p botzin-sim --test jump_speed_golden -- --include-ignored`: 390 ticks (3 standing, 1 running jump, 60 walking), position and velocity
  error 0.0000, landing ticks equal; the first launch (3 running jumps) and T-082's capture agree. Physics already matched the original: no sim fix was needed. If the owner still sees a difference in the browser,
  the cause is outside the sim step (shell tick pacing, input path, camera or animation); `HYPOTHESIS`.
- **Item 5.** Not run (the orchestrator runs the suites). WASM rebuilt (`work/t-174/sim-build.log`).

- **Orchestrator review (2026-11-09): PASS.** I ran the suites on the T-174 tree: `work/t-174/final-classic.log` 10/10, `final-e2e.log` exit 0, `final-mvp1.log` and `final-mvp2.log` 7/7. The completion line passes (`final-completion.log` lint; `final-completion2.log` format, typecheck, test 50/50, after formatting T-172's task file). The constants left in `player_move.rs` and `player_physics.rs` are engine constants, cited. The per-bot values come from `ArmorDef` (Bot01's datablock).
