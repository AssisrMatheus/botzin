# T-373: MessagePack only on the network; local handoffs use fixed binary layouts

- **Goal:** G3
- **Agent:** re-architect (design), then re-analyst
- **Oracle:** PASS when all of these hold:
  1. A design note (an amendment to ADR 0029, or a new ADR) states the owner rule for every in-process handoff (shell
     and WASM module, Rust host and sim crate, tool and module) and picks a fixed binary layout for each remaining
     site listed in "Sites" below. It cites ADR 0024 (frame), ADR 0029 (input block) and INV-NET-004.
  2. A check that fails when MessagePack reaches a non-network path: a test (Rust, bun, or both) over the
     workspaces' imports and dependencies that allows `@botzin/codec`, `botzin-codec-rs`, `botzin-input-codec`,
     `msgpackr` and `rmpv` only in the network modules on its allow list ("Sites", the network list). It names the
     offending file on FAIL. The check FAILs on HEAD before the change and PASSes after.
  3. Each non-network site in "Sites" is moved to its fixed layout or removed, with a parity test proving the new
     layout carries the same values as the old one (byte- or value-equal over the existing fixtures).
  4. No regression: `cargo test --workspace`, `bun test` of the touched workspaces, and the relay e2e and MVP 7/7
     modes through `tooling/run-record`, on one key. The network wire bytes (INV-NET-004) do not change.
- **Attempts:** 0/3
- **Depends on:** T-335 (its `sim-wasm.ts`, `ffi.rs` and input-block edits must be committed first)

## Objective

MessagePack is used only for messages that cross the network; every local handoff uses a fixed binary layout.

## Done when

- [ ] Oracle item 1: design note accepted by the orchestrator
- [ ] Oracle item 2: the guard check, FAIL on HEAD, PASS after
- [ ] Oracle item 3: every non-network site moved or removed, with parity tests
- [ ] Oracle item 4: no regression on one key

## Notes / evidence

Owner rule (2026-11-16, restated 2026-11-17): "msgpack is only for msgs between network", for any kind of networking.
ADR 0029 applied it to the per-tick input handoff (T-335); ADR 0024 / T-165 had already moved the sim-to-renderer
frame to a fixed binary layout. This task finishes the rest.

### Sites (inventory 2026-11-17, uncommitted T-335 tree)

Non-network, to move or remove:

- **Statics shape blob (shell to sim, once per match).** `encodeShapeBlob` (`apps/game/src/match/shape-blob.ts:114`)
  hand-writes a MessagePack map of shape key to DTS bytes; `match-engine.ts:761` passes it through `SimDocuments.shapes`
  (`sim-wasm.ts:66`); the sim reads it with `rmpv` in `StaticsWorld::from_blob` (`packages/sim/src/statics_world.rs:142`).
  `tooling/sim-derive/src/docs.rs:152` and `:185` mirror the encoder and decoder; tests in
  `packages/sim/src/tests/statics.rs` and `apps/game/src/match/shape-blob.test.ts`.
- **Snapshot export with a MessagePack tail.** `botzin_sim_snapshot` / `_ptr` / `_len` (`packages/sim/src/ffi.rs:1469`)
  write `@botzin/snapshot`'s layout, whose tail is MessagePack (`packages/snapshot/src/tail.rs`, `write.rs`;
  TS reader `packages/snapshot/src/snapshot.ts:199`). The match path no longer reads it (`match-driver.ts` and
  `net-driver.ts` read `session.frame`, `frame-reader.ts`). Remaining readers: `sim-wasm.ts:319` `snapshot()`,
  `tooling/sim-derive/src/wasm_peer.rs:50` (via `botzin_snapshot::read`), `packages/sim/src/tests/frame.rs` and
  `tests/ffi.rs`, `input-block.test.ts:330`. Move them to the frame (ADR 0024) and retire the export and the tail, or
  give the tail a fixed layout. `@botzin/snapshot/types` (types only) stays.
- **MessagePack step exports.** `botzin_sim_step` and `botzin_net_step` (`ffi.rs:410`, `:538`, `decode_tick_inputs`)
  and the shell's `stepEncoded` (`sim-wasm.ts:663`, `:775`), kept by ADR 0029 for the validator, `tooling/sim-derive`
  (`record.rs:129`, `wasm_peer.rs:276`) and the twin tests. Move the in-process callers to the input block
  (`botzin_sim_step_inputs`, `botzin_net_step_inputs`), then retire the exports. The twin parity tests that use the
  retired encoder as a reference may keep it inside the test file.
- **`tooling/sim-derive/src/tamper.rs`** (`rmpv`): classify. If it edits wire messages it is network; otherwise move it.

Network, stay on MessagePack (the guard's allow list; confirm each in the design note):

- `packages/codec`, `packages/codec-rs`, `packages/input-codec` (the codecs themselves);
- `packages/sim/src/net/` (`message.rs`, `session.rs`, `replay.rs`): peer messages, and the replay a peer sends to the
  validator;
- `packages/validator` (`replay.rs`, `engine.rs`): reads the replay and wire messages it receives. Its in-process step
  into the sim crate (`engine.rs:220`, `host.rs:227`) is a handoff, not a message: move it to the decoded `TickInputs`
  or the input block;
- `packages/transport/src/frame.ts`, `packages/relay-transport/src/protocol.ts`, `apps/relay` (relay protocol);
- `apps/game/src/match/chat-net.ts` (chat messages between peers).

Comment-only mentions to update when the code changes: `packages/sim/src/frame.rs:4`, `input_block.rs:7`,
`frame-reader.ts:3`.

## Questions

## Attempt log
