# 0029. The shell writes tick inputs as fixed records into a module-owned block; the wire stays MessagePack

- **Status:** Accepted (2026-11-17), after the independent `re-architect` review with T-335's validation (two text fixes applied). Extends
  [0024](0024-fixed-binary-frame-at-the-wasm-boundary.md) to the input direction. Supersedes nothing: `TickInputs` stays
  the schema ([0011](0011-mvp-simulation-in-rust-content-state-snapshot.md)) and the network message
  ([0009](0009-msgpack-implementation-per-language.md), INV-NET-004); only its in-process handoff from the shell to the
  module changes.
- **Date:** 2026-11-16

Owner direction (2026-11-16): "msgpack is only for msgs between network." This ADR applies it to the shell-to-sim
input handoff; network messages between peers keep MessagePack.

## Context

Each tick the shell hands one tick's inputs to the module like this:

1. `encodeTickInputs` (`apps/game/src/match/tick-inputs.ts`) fills pooled objects in the Rust struct's key order and
   calls `encode` from `@botzin/codec` (`packages/codec/src/msgpack.ts:343`: `wrap`, then `packer.pack`, then
   `new Uint8Array` around the result).
2. `session.step(bytes)` (`apps/game/src/match/sim-wasm.ts:465`, net `:538`) copies the bytes through `put`. That is
   `botzin_sim_alloc` (a Rust `Vec` per tick), a new `Uint8Array` view, and a `{ length, pointer }` object. Then it calls
   `botzin_sim_step` / `botzin_net_step` and frees the buffer.
3. `Run::step` (`packages/sim/src/ffi.rs:462`) and `Run::net_step` (`:370`) call `decode_tick_inputs`
   (`packages/input-codec/src/lib.rs`). That builds an `rmpv` value tree and a new `Vec<ClientInput>` every tick, and
   for a net session it keeps only the local client's input.

T-331 attempt 2 measured the TypeScript side on the real clock with T-214's gate v2: `tick-inputs.ts` into msgpackr
`Packr.pack` at about 57 B/frame (`docs/tasks/open/T-331-shell-glue-allocation.md`, "Not removed"). T-165's profile had
already shown it at 0.11 MB/s (`work/t-165/r1.heap.json`, ADR 0024 Context). The owner rule is that the heap may grow
with the app, but port code may not allocate per frame or per tick (T-214). T-331 could not just hand-write the bytes,
because MessagePack written in TypeScript is game-message encoding. INV-STRUCTURE-005 puts game-message encoding in
WebAssembly, and ADR 0009 Decision 2 limits `@botzin/codec` to the I/O layer's own messages.

These bytes never reach the network. In a net session the module keeps only the local `ClientInput`. The session then
stamps the tick and encodes its own frames with `encode_tick_inputs` in `packages/sim/src/net/message.rs:82`, inside
the envelope that `botzin_net_outgoing` returns. The relay and P2P transports carry those bytes and never look inside
(`apps/game/src/match/net-link.ts:3`). The other users of the input encoding, all Rust, are:

- the validator, which hand-writes MessagePack into a fixed 256-byte buffer and calls `botzin_sim_step` through
  wasmtime (`packages/validator/src/engine.rs:224`, `host.rs:227`);
- `tooling/sim-derive` (`record.rs:129`, `wasm_peer.rs:276`, `encode_tick_inputs` into `net_step` / `botzin_net_step`);
- `packages/rollback-gate`, which holds `TickInputs` values, not bytes;
- the sim's own tests.

ADR 0009 Decision 1 says a WASM↔JS shared-memory layout is a memory layout, not a message, so INV-NET-004 does not
cover it. ADR 0024 already uses this for the per-frame read.

## Decision

1. **Input block, layout version 1.** Each session (`botzin_sim_create*` and `botzin_net_create*`) allocates one input
   block of `MAX_CLIENTS` (256) records of 32 bytes when it is created. That is 8 KiB, never resized, and its address
   stays the same for the session's life. A record is little-endian:

   | Offset | Type | Field                                                |
   | ------ | ---- | ---------------------------------------------------- |
   | 0      | u32  | `clientId`, 0..=255                                  |
   | 4      | u32  | `equipSlot`, 0..=255, or `0xFFFF_FFFF` for none      |
   | 8      | u32  | flags: bit 0 `fire`, bit 1 `jump`; every other bit 0 |
   | 12     | f32  | `axes[0]` (x)                                        |
   | 16     | f32  | `axes[1]` (y)                                        |
   | 20     | f32  | `axes[2]` (z)                                        |
   | 24     | f32  | `yaw`                                                |
   | 28     | f32  | `pitch`                                              |

   Layout version 2 retains these offsets and adds two original Move buttons to the flag word. Bit 2 carries first person and bit 3 carries free look. The simulation checks these buttons when it updates the player's head and samples a corrected shot (`bin:0x4cd906..0x4cd91e`, `bin:0x4d5520`). All higher bits are reserved. The input digest and replay include both buttons.

2. **New exports in `packages/sim/src/ffi.rs`** (layout and decoder in a new `packages/sim/src/input_block.rs`):
   - `botzin_sim_inputs_layout() -> u32` returns 1.
   - `botzin_sim_inputs_ptr(handle)` and `botzin_sim_inputs_capacity(handle)` (records) describe the block.
   - `botzin_sim_step_inputs(handle, tick, count) -> u32` runs `tick` with the first `count` records.
   - `botzin_net_step_inputs(handle, now_ms, count) -> u32` finds the first record whose `clientId` is the local
     client and uses it, or the neutral input if there is none, exactly as `net_step` does today.

   Both decode into one `TickInputs` scratch held by the session. Its `Vec` capacity of `MAX_CLIENTS` is reserved at
   creation, and each tick it is cleared, refilled, taken out and put back, so it never allocates. They then run the
   code that `step` / `net_step` run after their decode. Return codes are the existing ones: 0, 6 inputs, 7 tick,
   9 no session, 10 stalled, 12 wrong kind.

3. **The decoder is as strict as `decode_tick_inputs`.** It returns 6 when:
   - `count` is greater than the capacity;
   - a `clientId` or a present `equipSlot` is greater than 255;
   - an unknown flag bit is set;
   - an f32 is NaN or infinite.

   It turns `-0.0` into `+0.0` (`value + 0.0`). Both codecs write `-0` as `0`: the shell's old MessagePack encoder
   (`Math.fround(v) + 0`) and `botzin-codec-rs` (`packages/codec-rs/src/lib.rs:166`, `:201-212`, pinned by
   `packages/input-codec/src/tests.rs:235`). The block carries raw f32 bits, so it must normalise too: the net session
   encodes the decoded sample, and without this a local peer would simulate with `-0` while the remote peer decodes `+0`
   from the wire, and the two could diverge. The tick is the `tick` argument, checked by `tick_with` as today (`SimError::InputTick`, 7). A net
   session takes no tick: it stamps its own, as it ignores the label today (ADR 0010).

4. **The shell writes and never encodes.** `apps/game/src/match/input-block.ts` holds the layout constants, a
   `DataView` writer `writeInputs(view, base, inputs)` (tests and tools) and `createInputImage(clients)`: a record image in
   the block's layout, written through `Uint32Array` / `Float32Array` views of one `ArrayBuffer` (T-335 attempt 3: an
   object field per value boxed doubles below V8's optimising tiers). `input-source.ts` writes each tick's inputs into
   its image (`InputBatch.image`; the batch's `ClientInput` entries are views of it). `sim-wasm.ts` does the following:
   - checks the layout version once when a session opens, and throws `SimExportError` on a mismatch;
   - copies the image into the block with one `Uint8Array.set`, over a byte view of `memory.buffer` rebuilt only when the
     buffer changes after memory grows (the `frameView` pattern); a batch without an image goes through `writeInputs`;
   - exposes `step(tick, inputs)` and `step(nowMs, inputs)` (net).

   The layout is written in three places (Rust `input_block.rs`, `writeInputs`, `createInputImage`); the byte-equality
   tests (`input-block.test.ts`, the Rust twins) pin all three to one another. A `Float32Array` store and `setFloat32`
   round ties to even, as `Math.fround` does, so the module reads the same f32 the MessagePack path carried.
   `match-driver.ts` and `net-driver.ts` call the new `step`. `encodeTickInputs` and the `@botzin/codec` import leave
   `tick-inputs.ts`, which keeps `ClientInput` and `neutralInput`.

5. **`botzin_sim_step` and `botzin_net_step` stay** with their MessagePack contract, unchanged. The validator, sim-derive,
   the Rust tests and earlier released builds use them (INV-NET-010: a released build stays re-simulable through the
   ABI it shipped with). `sim-wasm.ts` keeps them as `stepEncoded` for the parity tests only. No match path calls them.

## Wire format

Unchanged. The block never leaves the module. The net session encodes the frames it sends with `botzin-input-codec`,
as it does today, so relay, P2P, signed chunks (ADR 0020) and replays carry the same bytes. The owner does not need to
review the wire. Decision 3's strictness and `-0` rule keep the local and remote copies of an input equal.

## Why

- **MessagePack written into a reused buffer with no returned view.** This means a hand byte-writer in TypeScript like
  the validator's `encode_inputs`, or msgpackr `useBuffer`, writing straight into a module-owned buffer. It rejects
  three ways:
  - It keeps game-message encoding in TypeScript, which is the INV-STRUCTURE-005 concern T-331 stopped on.
  - It adds a third MessagePack writer beside `botzin-input-codec` and the validator's, which ADR 0009 Decision 2 forbids
    for workspaces other than `@botzin/codec`.
  - The module would still decode an `rmpv` tree and a fresh `Vec` every tick.

  msgpackr's `pack` returns a new subarray even with a reused buffer, and `@botzin/codec`'s `wrap` walks the value on
  every call.

- **Encoding in Rust through per-client scalar exports**, such as
  `botzin_sim_input(handle, index, clientId, x, y, z, yaw, pitch, flags, slot)` followed by `step`. This is viable and
  needs no shared layout, since wasm `f32` parameters round as `Math.fround` does. It loses on three counts:
  - Each tick costs `clients + 1` boundary calls instead of one.
  - The signature has ten arguments, and every field added changes it.
  - It departs from the pattern ADR 0024 set for the frame, a fixed layout at a stable address.

  It is the fallback if rebuilding the `DataView` after memory growth ever proves fragile.

- **Encoding with `packages/input-codec` or `packages/codec-rs` called from the shell.** These crates already run
  inside the module. To use them the shell would first have to pass the fields across, which is one of the two options
  above. Passing a value tree to `codec-rs` would allocate more than today.
- **Keeping MessagePack and accepting the site.** The owner rule (T-214, T-331) rejects this.

## Consequences

- A tick's input handoff allocates nothing in TypeScript: no encoder, no view, no `{ length, pointer }` object, no
  `botzin_sim_alloc`. Once warm it allocates nothing in Rust either. Rust's `net/message.rs` still allocates when it
  encodes outgoing envelopes.
- The input layout now exists twice, once in `input_block.rs` and once in `input-block.ts`. These tests keep them
  equal:
  - `packages/sim/src/tests/input_block.rs` has the decode table and twin FFI sessions. One twin steps through
    `botzin_sim_step` with `encode_tick_inputs` bytes and the other through the block. Their state hashes must be equal
    on every tick. Two net pairs (one through `botzin_net_step`, one through `botzin_net_step_inputs`) must have equal
    confirmed hashes and byte-equal `botzin_net_outgoing` messages, which is the wire-compatibility check.
  - `apps/game/src/match/input-block.test.ts` runs the WebAssembly build: twin sessions through `stepEncoded` (with
    `@botzin/codec` bytes) and the block for 2500 ticks of varied inputs (including `-0`, off-lattice axes and equip),
    with frames `toEqual` on every tick. It also checks that the error codes match.

  A field added to `ClientInput` must be added to both layouts, both tests and `botzin-input-codec`, with a layout
  version bump.

- The shell must not keep a view of the block across `step` calls. The module owns the block, and the shell writes it
  only just before `step`.
- Out of scope: the net path's per-message copies (`botzin_net_outgoing` through `memory.buffer.slice`, and
  `botzin_net_receive` through `put`). They are network I/O, not the input handoff, and need their own task if the
  allocation gate lists them in a net match.
