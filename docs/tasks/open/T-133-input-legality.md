# T-133: Input legality in the sim (Move clamp, quantise, equip check)

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** ADR 0020, Decision 7, row A, every item, verbatim (`docs/adr/0020-match-integrity.md`).
- **Attempts:** 1/3
- **Depends on:** T-127

## Objective

Port the original's `Move` clamp, quantise and unclamp (`bin:0x48c870`, `bin:0x48c7e0`, `bin:0x48c790`) and the equip-slot check, so out-of-range inputs act exactly as the original's legal range (INV-NET-008). A parity gap and a cheat: today a forward axis of 5.0 moves a bot 3.29 times as far.

## Done when

- [ ] ADR 0020 Decision 7 row A passes

## Notes / evidence

Orchestrator decision, 2026-11-07 (after attempt 1): the clamp itself is the original's behaviour and is ported here;
the clamp _event_ in row A is our own integrity signal, not the original's, and emitting it on an otherwise
event-free tick would add a per-tick allocation. It moves to T-125 (caller-owned, allocation-free event buffers).
Every other item of row A stands. `tooling/rust-gate` joins the write paths to fix the negative gate's copied
workspace keeping an excluded `default-members` entry.

## Questions

- The owned `Vec<TickEvent>` returned by `tick_with` allocates when the first event is pushed. How should the event API
  be changed to report off-lattice input without a new per-tick allocation? Its consumers include
  `packages/rollback-gate`, outside this task's write scope. See `docs/mail/orchestrator.md`.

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
