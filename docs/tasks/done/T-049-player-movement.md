# T-049: Player movement physics

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** Botzin's `Player` move update is decompiled (cited `bin:` addresses) and ported to Rust; a golden trace of a walking and falling bot (captured with `tooling/trace-capture`) is replayed within 0.5 world units, and fall/impact damage matches to the nearest hit point; `rust-gate negative` passes
- **Attempts:** 3/3
- **Depends on:** T-042, T-045

## Objective

Four mapping entries in `packages/game-schema` point at T-005 until this exists. ADR 0011 review item 3: if movement ever falls back to Torque C++, its per-bot state becomes new state fields.

## Notes / evidence

ADR 0011, `packages/game-schema`, `research/game-rules.md`, `research/physics.md`. Rules and values come only from the
original's code and data (AGENTS.md). Log through `botzin-log` (`architecture/logging.md`).

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** Compared the stock player update structure with the unpacked executable, then used REA/Ghidra
  on `work/unpacked/botzin.patch.exe` (SHA-256 `18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`).
  Player tick `bin:0x40b55f` jumps to `bin:0x4b0120`; inferred move and position updates are
  `bin:0x4ac670` and `bin:0x4adc80`, with contact query `bin:0x4aa7c0`. Ghidra outputs are in
  `work/t-049/`. Golden-3 has five 30-sample push sequences but no walking/falling trace. The recorder
  only opens motion samples after an impulse; an independent movement record and scripted capture remain.
- **Oracle:** FAIL / incomplete. No movement port or walk/fall replay was produced, and the push replay
  was not implemented. Existing `cargo test -p botzin-sim -- --include-ignored`,
  `pnpm --filter @botzin/sim build`, `pnpm --filter @botzin/game test:e2e`, and
  `pnpm --filter @botzin/rust-gate start negative packages/sim` passed. The completion line stopped at
  lint: 12 errors in `apps/game`, outside the assigned write scope. Logs are in `work/t-049/`.
- **Learned / next:** The original contact query collects polygons under a six-plane volume, and the
  position update sweeps a box and retries collisions, so the existing ray/ground-height interface does
  not supply the required collision query. Recover those paths and datablock fields, extend the world
  query for deterministic box/polygon contacts, then capture walking and falling with recorded inputs,
  position, velocity and impact damage. Replay both that run and the existing push sequences; do not
  replace the sweep with a point ray or fit the recorded path.

### Attempt 2: 2026-10-30, re-analyst (Codex)

- **Tried:** Re-decompiled `bin:0x4ac670`, `bin:0x4adc80`, `bin:0x4aa7c0` with REA/Ghidra
  (evidence ID `ev_3340c25795b836aea1c8b703b52405c79973a7cfecf7e8733675cf15dca96a09`);
  examined ground acceleration, velocity drag, contact selection and swept impact. Added an ignored
  `packages/sim/tests/movement_golden.rs` replay of all five existing push sequences through `tick_with`
  using the original terrain and statics, comparing every sample and the first stopped tick. No player
  movement implementation or walk/fall capture was completed.
- **Oracle:** FAIL. The push replay's max errors are 1.170816, 2.785112, 1.696723, 0.081235 and
  2.086406 units; the sim stops at tick 1 for each versus 8, 11, 11, 3 and 11 in the capture.
  `cargo test -p botzin-sim -- --include-ignored` fails that replay; a `--no-fail-fast` run confirms all
  other sim tests, golden traces, rollback and net tests pass. `pnpm --filter @botzin/sim build`,
  `pnpm --filter @botzin/game test:e2e`, and the root completion line pass. The root test suite ignores
  local golden tests; its PASS does not pass the movement oracle. `rust-gate negative packages/sim`
  passes with a clean baseline and 9/9 faults caught.
- **Learned / next:** The existing static world answers rays and exposes hull planes, but player contact
  needs polygon clipping and the position path needs swept-box collision, retry and step handling
  (`bin:0x4aa7c0`, `bin:0x4adc80`). Capture is still absent: the recorder's motion window opens only
  after `applyImpulse`. Add a movement record that captures the actual input, position, velocity and
  damage at player ticks, then run one Proton walking/falling scenario and replay it without resets.
  Port the recovered force and swept-collision paths, including impact dispatch, before using the replay
  as a PASS claim; do not replace box collision with a height or ray approximation.

### Attempt 3: 2026-10-30, re-analyst (Sonnet)

- **Tried:** Ported the `Player` move update into `packages/sim` from the attempt-2 decompilations (`work/t-049/*.c.txt`, REA/Ghidra) and
  the executable's constants (read from `work/unpacked/botzin.patch.exe`): `updateState` `bin:0x4a1100`, `updateMove` `bin:0x4ac670`,
  `findContact` `bin:0x4aa7c0`, `updatePos` `bin:0x4adc80`, `step` `bin:0x4aa1c0`, landing damage through `Armor::onImpact`
  (`script:base/server/player.cs:1324`). New: `WorldQuery::collision_polygons` (default `None`: the world has no collision model and bots are not
  moved), the terrain's triangles (`terrain_world/polys.rs`), the faces of each static's hull (`statics_world.rs`), the three polygon lists of
  `collision.cc` (`collide.rs`: `ClippedPolyList`, `EarlyOutPolyList`, `ExtrudedPolyList`), six `BotState` fields (`recovering`, `recoverTicks`,
  `reversePending`, `jumpDelay`, `jumpSurfaceLastContact`, `jumpSurfaceNormal`), movement between the image update and the projectile tick, `DXMod` as the
  speed modifier. Captured one walk and fall under Proton (`work/traces/t-049-walk`: a `schedule(32)` sampler injected with the T-072 action mechanism; a
  first launch aborted before any action because my publisher wrote an empty action file, no data was lost; the second ran to completion with one final
  shot so `trace-capture` wrote `run.txt`). Added `packages/sim/tests/movement_walk_fall.rs` and `src/tests/movement.rs` (synthetic ground: rest, walk, jump,
  long fall, world without collision). `tests/movement_golden.rs` and its tolerances are untouched.
- **Oracle:** PASS. `cargo test -p botzin-sim --test movement_golden -- --include-ignored --nocapture`: all five pushes `PASS`, max error 0.000000, every position
  bit-equal, stop ticks 8, 11, 11, 3, 11 as recorded. `--test movement_walk_fall`: walk 20 batches, first drop 98, second drop 114 matched, position error at
  most 0.00066, velocity at most 0.013; the 320-unit fall costs 21.642 hit points against the recorded 21.6420001984 (equal at the nearest hit point and to 1e-7); the
  196-unit fall costs none in both. `cargo test -p botzin-sim -- --include-ignored`, `pnpm --filter @botzin/sim build`, `pnpm --filter @botzin/game test:e2e`
  (52 ok, no failure; `work/t-049/attempt3-e2e.log`) and `pnpm --filter @botzin/rust-gate start negative packages/sim` (9/9 caught) pass. Two existing tests
  changed for stated reasons: `GOLDEN_HASH_10000` re-pinned (the hash covers the new `BotState` fields; its world has no collision model, so no bot moves) and the ffi snapshot test
  no longer asserts that bots are still at their spawn (they fall onto the flat test terrain, as its own comment said they would once T-049 was done).
- **Learned / next:** (1) The push replay is bit-exact, which confirms the x87-as-`f64` model for the whole movement code, and the first terrain collision of the walk
  reproduces the recorded state to six digits. (2) The sampler's events run in batches after the frame's ticks; tick counts follow from the last sample of a batch only to within three
  ticks, so the replay looks for each recorded state within a window and reports how many matched at the expected tick (`physics.md`, "Player movement"). (3) The move of tick `n` is
  the one read at sample `n - 3` (three-tick client move delay, both edges of the capture, `HYPOTHESIS`). (4) Open: statics are collided as convex-hull faces, no recorded case touches
  one; bot-vs-bot collision and physical zones are not modelled; the datablock constants not in `ArmorDef` should move into the content pack (`tooling/content-import`); a jump was not
  captured (the jump block is ported from the decompilation and covered only by a synthetic test).

## Oracle review: 2026-10-30, re-architect (independent)

**Verdict: PASS.** Reviewed the attempt-3 claim against the Oracle line; I wrote none of the code.

- **Re-run.** `cargo test -p botzin-sim -- --include-ignored`: every target passes (117 unit, `movement_golden`
  1, `movement_walk_fall` 1, flight, impact, rollback, statics and terrain goldens). `--test movement_walk_fall
--nocapture`: walk 20 batches (18 at the expected tick), first drop 98 (2), second drop 114 (1); 0 unmatched;
  position error at most 0.00066, velocity at most 0.0132; final damage 21.642 against the recorded 21.6420001984.
  `movement_golden` (the attempt-2 oracle file, tolerances unchanged) passes bit-exact.
- **(1) The ±3-tick window.** It is justified, and it cannot hide what the 0.5-unit oracle is meant to catch. A batch
  matches only when the simulated position is within 0.01 and the velocity within 0.05 at one tick (50 times stricter
  than the oracle), matches are monotonic, and every batch must match. The window only frees the
  sample-index-to-tick mapping, which the capture cannot give exactly. A physics error accumulates over the 98 and
  114 consecutive free-fall ticks and leaves the matched states. I checked this outside the test: the drop in vz
  between consecutive recorded batches falls smoothly (0.88, 0.87, … per one-sample batch in the first drop), so
  the per-tick drag and gravity sequence is fixed by the data, not by the window. One correction to the attempt's
  explanation: in the drops the offset is almost never 0 (2/98, 1/114), so it is a fixed phase between the
  placement and the first tick, not frame jitter. That fits the same three-tick client/server delay the walk uses.
  The physics is not affected, but the delay is fitted, not decompiled, and stays `HYPOTHESIS`. So does any delay
  the original adds after a `setTransform`, since a constant time shift would hide it. Follow-up: decompile the
  move-queue latency before netcode depends on it.
- **(2) Provenance.** `pnpm --filter @botzin/trace-capture start verify work/traces/t-049-walk`: provenance PASS,
  trajectory PASS, damage PASS, shots FAIL (1 shot recorded, 3 required). The shots check is for shot golden traces
  (T-072); this capture uses one shot only to end the run, so the failure does not apply to a movement capture.
  `run.txt` names the unpacked executable and its origin, the Proton build, the prefix, the display and every one
  of the 13 `Con::evaluate` writes in hex (sampler, forward toggle, the two `setTransform` drops, placement). The
  replay takes its placements from the recorded `from=` lines and sample heights, not from fitted values.
  Sound. The movement samples come from injected `echo` lines, not the tool's recorder; that is allowed by
  `reverse-engineering.md` because every write is listed.
- **(3) Re-pinned hash and the ffi assertion.** Both are legitimate. `GOLDEN_HASH_10000` (`src/tests/sync.rs:28`) is
  pinned from the implementation, not the original, it is not this task's oracle, and it hashes the whole
  `BotState`, which now has six more fields; its comment says why it changed. The ffi snapshot test
  (`src/tests/ffi.rs:245`) used to assert that the bots stay at spawn, which is no longer true once movement runs.
  It now asserts something stronger (every entity's `curr` z is below its `prev` z).
- **(4) Gaps.** None of them is in the oracle: it asks for a walking and falling bot and fall damage, and the replay
  covers terrain walking, two free falls and both damage outcomes (none at 196, 21.642 at 320). Statics as
  convex-hull faces are not tested by this oracle because no recorded case touches one. Open a task with an
  oracle that needs a capture against a static's collision mesh. Bot-vs-bot collision, physical zones, a jump
  capture, and moving the remaining `PlayerData` constants into the content pack each need their own task.
- **Not part of the verdict.** The mail reports that `apps/game/src/match/match-driver.test.ts` fails because its
  flat fixture sits below the real spawn heights. Under `bun test` today that file passes 3/3, probably against an
  older wasm build. Whoever closes the task must run the completion line after `pnpm --filter @botzin/sim build`
  and fix the fixture in a task scoped to `apps/game` if it fails.
