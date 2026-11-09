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
- **Attempts:** 0/3
- **Depends on:** T-049, T-082; T-170 and T-173 (all write `packages/sim`; start after T-170 is committed and do not
  run beside T-173)

## Objective

The owner reports (2026-11-08) that the bot's jump physics, jump speed and movement speed do not match the original; validate
every value and path from the original's code and fix the port where it differs.

## Done when

- [ ] Oracle item 1
- [ ] Oracle item 2
- [ ] Oracle item 3
- [ ] Oracle item 4
- [ ] Oracle item 5

## Notes / evidence

- Prior work: T-049 (movement, replayed against push sequences), T-081 (collision), T-082 (move delay and jump).
  `docs/research/sim-core.md` says the jump path was not in either trace.

## Questions

## Attempt log
