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
{ format: "botzin-replay", version: 4,                      // 2 versions, 3 seats and signatures (T-526), 4 departures (T-528)
  header: { build: { sim, content, terrain, shapes },        // hashes the shell passes in (ReplayHeader)
            versions: { sim, client, assets },
            start: { setup, seed: [a, b], tickMs, clients: [id, id],
                     seats: [ { key, account | nil, level, commit, reveal } ... ] },  // [] when unsigned
            end:   { tick, reason, capped,
                     departures: [ [client, last] ... ] } },  // agreed departures landing inside the replay; [] if none
  signatures: { scheme: "ed25519", matchId } | nil,          // nil when the header names no seats
  inputs: [ [run ...], [run ...] ],                          // per client, ascending id
  chunks: [ [tick, hash, [digest0, digest1], [sig0 | nil, sig1 | nil] | nil] ... ] }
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

## Signatures and seed (T-526)

ADR 0020 follow-ups E and F, INV-NET-007, INV-NET-009. Code: `packages/sim/src/net/integrity.rs` (keys, messages,
commit-reveal), the recorder (`Recorder::set_signer`, `add_signature`, `sign_end`, `signature`), the C-ABI in
`packages/sim/src/ffi/replay.rs`, and the validator's `integrity_checks` (`packages/validator/src/validate.rs`).

- **Seats.** `header.start.seats` lists the human seats in client order (CPU seats are not replay clients and sign
  nothing, ADR 0061): the per-match Ed25519 public key (32 B), the account id (nil for a guest; binding it to the key is
  the room's seat ticket, T-527), the committed level 1 to 3 at launch (ADR 0062, Decision 2), the commitment and the
  revealed nonce (32 B each).
- **Seed.** `commit = SHA-256(nonce)`; `seed` = the first 8 bytes of `SHA-256(nonce_0 ‖ nonce_1 ‖ …)` in seat order,
  as two little-endian `u32` words. Recording refuses a header whose seed is not the seats' commit-reveal.
- **Match id.** `SHA-256` over a length-prefixed encoding of the whole start record (`"botzin-start/1"`, the build and
  document hashes, the versions, the setup, the seed, `tickMs`, the client ids and every seat field). The root
  `signatures.matchId` names it; the validator recomputes it, so any header edit is caught.
- **Chunk signature.** Each seat signs, at every checkpoint, `"botzin-chunk/1" ‖ matchId ‖ tick u32 LE ‖ client u8 ‖
digest ‖ hash u64 LE` (91 bytes). The digest is the seat's running SHA-256 from tick 1, so it chains every chunk to all
  earlier ones (ADR 0020's `prevDigest` is folded into it). Ed25519 is deterministic: both peers export the same bytes.
- **Flow.** The local seat signs each whole chunk as it is confirmed (on the confirmed path only, never in a rollback);
  the shell sends it to the other seats, whose recorder verifies it against that seat's key and the inputs it confirmed
  before keeping it (`Forged` means a forwarder changed a frame or the seat sent inputs it did not sign: the ranked match
  is disputed). After the verdict each seat signs the tail checkpoint (`sign_end`) and the seats exchange those too.
- **Validator order.** Capped; signatures without seats (`SignaturesUnverifiable`); build and documents; setup;
  shape; then for a signed replay: commit-reveal (`CommitmentMismatch`, `SeedMismatch`, cheaper than any signature),
  keys valid and distinct, match id, then every chunk's signatures (`MissingSignature`, `WrongSigner` when another
  seat's key made it, `BadSignature`); then the re-simulation, where an input that is not what its seat signed fails as
  `DigestMismatch`. `validate_ranked` refuses a valid unsigned replay (`Unsigned`).
- **Library.** `ed25519-dalek` 3.0 with `curve25519-dalek` 5.1 (no default features; `fast`, `zeroize`; 2.2 pulled `curve25519-dalek` 4.1.3, which cargo-deny refuses for RUSTSEC-2026-0620): builds for `wasm32-unknown-unknown`
  without `getrandom` because the shell supplies the secret. Measured in the debug test build: 100 chunk signatures
  inside 3 000 recorded ticks, 0 allocations per tick (`signing_a_chunk_allocates_nothing`).
- **Size.** Each chunk grows by two 64-byte signatures (about 134 B with framing): about 84 KB more for a 10-minute
  match (625 chunks). The row G cap of 65 536 ticks then bounds the chunk table at about 470 KB, still under 1 MiB.

## Departures (T-528)

ADR 0062 ("dropped"), INV-NET-006. A seat that leaves on purpose (its farewell, or a tick the shell agreed,
`NetSession::departures`) plays its real inputs through its last stamped tick `last` and neutral ones after; every peer
runs `respawn::leave_client` for it right after tick `last + 1`, which marks it not connected (the original's
`DroppedClients`). The recorder writes the departures that land inside the replay (`last + 1 <= end.tick`) in
`header.end.departures`, ascending by client; an export cut earlier names none.

- **Re-simulation.** The validator steps tick `last + 1`, then calls the engine's `leave` (`Session::replay_leave`, the
  `botzin_sim_replay_leave` export), so its state and the seat's `dropped` are the peers' own. A module without that
  export re-simulates only replays nobody left.
- **Shape.** One departure per client at most, ascending, inside the match; every run of a departed client after
  `last` must be neutral (`Malformed("a departed client still plays")`).
- **Signatures.** A departed seat stops signing: its signature may be missing at checkpoints after
  `last - DEPARTURE_GRACE` (`WINDOW + D_MAX + CHUNK_TICKS` = 41 ticks: its confirmed tick trails its stamps by at most
  the delay and the window, plus one chunk for the signature still on its way). Every earlier checkpoint carries it.
  The departure itself is attested by the remaining seats: every state hash after `last + 1` includes the leave and
  they sign it. A remaining seat could still claim a departure that did not happen; the leaver's own report, or
  disagreeing reports, void the match (ADR 0062, Decision 1).
- **Tests.** `a_departure_is_recorded_and_re_simulates` (`packages/sim/src/net/replay_tests.rs`) and
  `a_signed_replay_with_a_departure_validates_and_reports_dropped` (`packages/validator/src/signed_tests.rs`).

## Ranked recovery (T-555)

Version 5 adds a root `recovery` array in client order. A seat with an absence carries a list of active intervals. Each entry is `[epoch, start, end, publicKey, receipt]`. Epoch zero starts at tick 1. Its receipt authenticates the input prefix through the last tick the seat played. Each return starts a new epoch at the first tick with locally authored input. The signed message binds the match id, client id, epoch, inclusive bounds and input digest. Seats with uninterrupted play retain their original checkpoint proofs.

The gaps between intervals, and any trailing gap through departure or verdict, use neutral controls. The directory supplies the validator with independently authenticated boundaries for the registered match and seat. Re-simulation checks those controls and applies any recorded expiry at its agreed tick. A delayed expiry can change state hashes while keeping the signed input stream and receipts intact. When seats drop in turn, a returning page takes the recording over from the survivor's proof (its held chunk signatures and each seat's epochs) and re-records the match from the hand-over, so either seat's page can report a replay with both seats' epochs ([match validator](../specs/networking/match-validator.md#absence-and-recovery)). [Ranked match reporting](../specs/networking/match-report.md#absence-and-recovery).

## Final checkpoint (T-135)

When `end.tick` is not a multiple of 30, `chunks` ends with one more entry at `end.tick` (hash and digests of the last tick). An export cut before the last recorded tick ends on the last whole chunk. This attests the tail inputs.
