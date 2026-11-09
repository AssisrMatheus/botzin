# 0024. The shell reads a fixed binary frame in place; the MessagePack snapshot tail leaves the per-frame path

- **Status:** Accepted (owner, 2026-11-09; proposed by T-165 attempt 1). **Supersedes in part** [0011](0011-mvp-simulation-in-rust-content-state-snapshot.md)
  Decision 3, for the shell's per-frame read only: the HUD, events and cancellations reach the shell as fixed records
  instead of the MessagePack tail. The v5 snapshot, its writer, its reader and its tests stay as they are.
- **Date:** 2026-11-09

## Context

Every drawn frame the match driver called `botzin_sim_snapshot`, copied the bytes out of linear memory
(`memory.buffer.slice`), and decoded them with `@botzin/snapshot`'s reader into fresh objects: a new snapshot, a new
entity object with two new poses and a new name string per entity, and, once per tick, a MessagePack decode of the
tail (`{hud, events, cancelledEvents}`) plus a shape check over the decoded tree. T-158 attempt 3 measured that
boundary at about 0.5 MB/s, and the owner asked for a per-frame allocation near 4 KB (1 MB/s at 240 Hz), which leaves
no room for a per-frame decode. T-165 heap profile `work/t-165/r1.heap.json` (real-clock match, SwiftShader): the
read path is 0.21 MB/s and `encodeTickInputs` 0.11 MB/s, against 3.5 MB/s in `draw`.

ADR 0009 Decision 1 already says a per-frame WASM↔JS snapshot is a memory layout, not a message, so INV-NET-004 does
not apply to it. ADR 0011 Decision 3 chose MessagePack for the tail because it "changes a few times per turn"; since
then the tail is written every tick (the clock and the charge change every tick, `Run::write_snapshot`).

## Decision

1. `packages/sim` exports `botzin_sim_frame(handle, alpha)`, `botzin_sim_frame_ptr` and `botzin_sim_frame_len`
   (`packages/sim/src/frame.rs`, layout version 1, magic `BZFR`). A frame is a 32-byte header, the v5 snapshot written
   with a skipped tail (header, entity table, name pool: unchanged), and, once per tick under the v5 tail rule, a tail
   of fixed records: a 64-byte HUD block, 24-byte client rows, 56-byte event records, `u32` cancelled ids and a UTF-8
   string pool. The module keeps the frame in one buffer, so its address is stable from frame to frame.
2. The shell reads it in place (`apps/game/src/match/frame-reader.ts`) through one `DataView` over linear memory,
   rebuilt only when memory grows. It hands out the same `RenderSnapshot` type. Values a consumer may keep (entities,
   poses, positions, client rows, team scores, wind direction, events) are immutable and are made only when their
   values change; the two containers read every frame (the snapshot and its HUD) are double-buffered.
3. A session reads either frames or v5 snapshots, never both: both take the same pending events. The match and net
   drivers read frames. `botzin_sim_snapshot` stays for `@botzin/snapshot`'s tests and any tool that wants v5 bytes.

## Why

- **Keep the v5 snapshot and read it in place, decoding the tail only when it changes** (the smallest change): the
  tail changes every tick, so the decode and its shape check would still run 31 times a second.
- **A new v6 layout in `packages/snapshot`** (one format instead of two): it changes the contract of a package other
  tasks and tests rely on (`packages/snapshot` round-trip tests, `fixtures/snapshot.mvp.json`), and T-165 may not edit
  it. The frame wraps the v5 head unchanged, so the v5 contract keeps its tests and the frame adds only the tail.
- **FlatBuffers or another zero-copy schema library** (a generated reader): a dependency on both sides and a code
  generator for about 30 fields; the hand layout is pinned by a parity test instead.
- **Mutating one snapshot object in place every frame** (no allocation at all): consumers keep pieces of a
  snapshot across ticks (`toMatchHud` stores `teamScores` and the client rows in the bus state, the effects queue
  events), so in-place mutation would change values behind them. Copy-on-change keeps the old reader's guarantee.

## Consequences

- An idle match allocates nothing on the read path; a tick allocates only for what changed (a bot whose action thread
  advances gets a new entity record, its unchanged poses are reused; new events are new objects).
- Two layouts now describe the same snapshot. The oracle that keeps them equal: `packages/sim/src/tests/frame.rs`
  (3000 ticks, every frame decoded and compared with the v5 snapshot of a twin session, equal state hashes) and
  `apps/game/src/match/frame-reader.test.ts` (2500 ticks through the WebAssembly build, the frame reader's snapshot
  `toEqual` the v5 reader's). A field added to `RenderSnapshot` must be added to both layouts and both tests.
- The shell must not hold a snapshot object or a HUD object across two reads and expect it unchanged; it may hold
  anything inside them.
