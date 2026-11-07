# T-133: Input legality in the sim (Move clamp, quantise, equip check)

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** ADR 0020, Decision 7, row A, every item, verbatim (`docs/adr/0020-match-integrity.md`).
- **Attempts:** 2/3
- **Depends on:** T-127

## Objective

Port the original's `Move` clamp, quantise and unclamp (`bin:0x48c870`, `bin:0x48c7e0`, `bin:0x48c790`) and the equip-slot check, so out-of-range inputs act exactly as the original's legal range (INV-NET-008). A parity gap and a cheat: today a forward axis of 5.0 moves a bot 3.29 times as far.

## Done when

- [x] ADR 0020 Decision 7 row A passes with the event deferred as decided below

## Notes / evidence

Orchestrator decision, 2026-11-07 (after attempt 1): the clamp itself is the original's behaviour and is ported here;
the clamp _event_ in row A is our own integrity signal, not the original's, and emitting it on an otherwise
event-free tick would add a per-tick allocation. It moves to T-125 (caller-owned, allocation-free event buffers).
Every other item of row A stands. `tooling/rust-gate` joins the write paths to fix the negative gate's copied
workspace keeping an excluded `default-members` entry.

## Questions

- Resolved: the orchestrator assigned the allocation-free event to T-125, as noted above.

## Attempt log

### Attempt 1: 2026-11-07, re-analyst (Codex)

- **Tried:** compared both stock Torque `gameConnectionMoves.cc` files and Ghidra decompilation of
  `bin:0x48c870` and `bin:0x48c7e0` on the unpacked copy (SHA-256 `18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`). Ghidra did not identify `0x48c790` as a procedure. Corrected the existing missing-slot equip behavior and added `absent_equip_slot_is_ignored`.
- **Oracle:** incomplete; `cargo test -p botzin-sim` PASS, including sync; the Move lattice, clamp event and
  forward-axis equivalence remain unimplemented. `GOLDEN_HASH_10000` unchanged. No oracle or golden changed.
- **Blocker:** a first `Ctx::emit` pushes into a new empty owned `Vec<TickEvent>` each tick, allocating; the
  requested event needs an allocation-free event return design and consumer changes outside this write scope.
- **Negative gate:** `pnpm --filter @botzin/rust-gate start negative packages/sim` FAIL before checks: temporary
  workspace lists `packages/rollback-gate` as a default member but excludes it from members. Tool fix outside scope.
- **Completion line:** `pnpm lint && pnpm format && pnpm typecheck && pnpm test` PASS.

### Attempt 2: 2026-11-07, re-analyst (Codex)

- **Tried:** ported the original's axis and angle encoding and decoding at the movement input boundary, without
  allocating or emitting a new event. Added lattice, wrapping and 30-tick speed-hack tests. Fixed the negative
  gate's copied workspace to restrict both `members` and `default-members` to the selected crate.
- **Evidence:** `research/move-clamp.md`; the original unequips on an absent tray entry, whereas ADR 0020
  requires ignoring it. The port follows the ADR and the orchestrator has been notified of the difference.
- **Hash:** `GOLDEN_HASH_10000` remains `0xf308_ce6d_f568_66f1`; the 10,000-tick sync test passes.
- **First negative-gate run:** all 9 injected faults were caught, but baseline lint failed on digit grouping;
  corrected the Rust constant and reran the gate.
- **Oracle:** `cargo test -p botzin-sim` PASS; `rust-gate negative packages/sim` PASS, clean baseline and 9/9
  fault checks caught. The clamp event is deferred to T-125 by the orchestrator decision above.
- **Completion line:** FAIL at lint on two sorting errors in the concurrently edited, out-of-scope
  `apps/game/src/renderer/nameplate.ts`. Running the remaining stages separately: format and typecheck PASS;
  test FAIL in `apps/game/src/renderer/loaded-world.test.ts` on four materials with null `colorNode`, reproduced
  when run alone. The orchestrator was notified. `pnpm --filter @botzin/rust-gate test` PASS.
- **Completion retry:** after the concurrent game changes were updated, `pnpm lint && pnpm format && pnpm
typecheck && pnpm test` PASS, including the previously failing game test.
- **Continuation, 2026-11-07:** ADR 0020 was amended to follow `Player::equipItem`
  (`script:base/server/player.cs:1436`): an absent or out-of-range tray entry unequips. Removed the guard and
  replaced its test with `empty_equip_slot_unequips_the_weapon`, covering both cases; targeted test PASS.
  The completion line PASS; `GOLDEN_HASH_10000` remains `0xf308_ce6d_f568_66f1`.

### 2026-11-07 orchestrator: closed

PASS. `cargo test -p botzin-sim`: 167 passed, including `forward_five_moves_exactly_as_far_as_one`,
`axes_clamp_and_quantise_to_the_move_lattice`, `all_angle_codes_decode_to_the_original_lattice` and
`empty_equip_slot_unequips_the_weapon` (`base/server/player.cs:1436`); `GOLDEN_HASH_10000` unchanged; the rust-gate
negative gate catches 9/9 faults; the completion line passed. The clamp event moved to T-125 (orchestrator decision
above). Evidence: `docs/research/move-clamp.md` (`bin:0x48c870`, `bin:0x48c7e0`, `bin:0x48c790`).
