# Replay format and recorder (T-134)

ADR 0020, Decision 4 and Decision 7 row B. Code: `packages/sim/src/net/replay.rs` (recorder, export), hooked into
`NetSession::advance_confirmed` in `net/session.rs`; tests in `net/replay_tests.rs`.

## Where it lives

In `botzin-sim`'s `net` module, not a new crate. The recorder must see each tick exactly when the session confirms it
(`advance_confirmed`, a private step), and it needs only `ClientInput`, a state hash and `sha2`. A separate crate would
only add a workspace and a dependency edge for about 300 lines. Row C's validator reads the replay with `botzin-codec-rs`
and calls `replay::digest_input`, so it can still be a separate crate later.

## What is recorded

Only confirmed ticks, in order, once each. A confirmed tick's inputs are real and final, so rollbacks, input delay and
message loss cannot make two peers record different bytes.

```text
{ format: "botzin-replay", version: 1,
  header: { build: { sim, content, terrain, shapes },        // hashes the shell passes in (ReplayHeader)
            start: { setup, seed: [a, b], tickMs, clients: [id, id] },
            end:   { tick, reason, capped } },
  signatures: nil,                                           // row E
  inputs: [ [run ...], [run ...] ],                          // per client, ascending id
  chunks: [ [tick, hash, [digest0, digest1], nil] ... ] }    // last slot: chunk signature, row E
run   = [tick, x, y, z, yaw, pitch, flags, equip | nil]      // flags = fire | jump << 1
```

- Input runs: written only when a client's input differs from its previous confirmed input (full `ClientInput`
  equality). Before the first run a client is neutral. Floats are written as the codec writes them (float64 holding the
  f32 value; integral values shrink to integers; `-0` becomes `0`).
- Chunks: every `CHUNK_TICKS` (30, `HASH_EVERY`) confirmed ticks. `hash` is `state_hash` after the tick. Each digest is a
  running SHA-256 over every confirmed input of that client from tick 1: per tick `tick u32 LE, client u8, axes 3 x f32
LE, yaw f32 LE, pitch f32 LE, flags u8, equip u8` (27 bytes, `-0` folded to `0` so the digest survives the
  MessagePack round trip). A validator recomputes it from the runs.
- Encoding: odinlite MessagePack through `botzin-codec-rs` (INV-NET-001/004), hashes as unsigned integers like
  `NetMessage.hashes`. The file is byte-equal between peers when `end.tick` and the header are equal.

## Allocation

`Recorder::new` reserves both run buffers (`ReplayLimits.max_runs` per client) and the chunk table (`max_ticks / 30 + 1`).
`record` allocates nothing (SHA-256 contexts are cloned on the stack). A match that outgrows the limits stops recording
(`capped_at`, `end.capped = true`); it never grows a buffer. Export allocates once, off the tick.

## Size (measured by the oracle tests)

| Match                                                             | Replay bytes | Per minute |
| ----------------------------------------------------------------- | ------------ | ---------- |
| T-127 scripted match, 18 750 ticks (10 min), 60 ms link, 2 % loss | 54 866       | 5 487      |
| Synthetic stick and trigger pattern, 1 500 ticks (48 s)           | 10 775       | 13 469     |

For the scripted match the chunk table is the bulk (625 chunks x about 82 B, the two 32 B digests being incompressible);
the input runs are a few KB. The T-127 spike stored 2 382 404 B for the same length, so this is about 43 times smaller.
`HYPOTHESIS`: real players change input more often than the scripted turns; the synthetic pattern (a change every
few ticks) is the pessimistic bound.

Cap proposal for row G: `max_ticks` 65 536 (about 35 minutes, the session's hash-log cap) bounds the chunk table at
about 180 KB; with `max_runs` 20 000 per client (about 28 B per run when nothing is integral) the file stays under
1 MiB uncompressed, the cap ADR 0020 floats.

## Not done here

Signatures (row E) have empty slots. The shell-side wiring (FFI export, passing hashes of the documents) and the
validator (row C) are later tasks; `ReplayHeader` is what the shell fills in.

## Final checkpoint (T-135)

When `end.tick` is not a multiple of 30, `chunks` ends with one more entry at `end.tick` (hash and digests of the last tick). An export cut before the last recorded tick ends on the last whole chunk. This attests the tail inputs.
