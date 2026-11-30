# T-526: Signed inputs and commit-reveal seed for ranked matches

- **Goal:** G4
- **Agent:** re-architect
- **Oracle:** `cargo test -p botzin-sim net::replay` and `cargo test -p botzin-validator`: a replay whose every input
  chunk carries its author's Ed25519 signature validates; one changed input byte, a chunk signed by another seat, or a
  seed that does not match the revealed commitments fails with its own reason
- **Attempts:** 1/3
- **Depends on:** none

## Objective

Ranked matches carry inputs signed by their author (INV-NET-007) and a seed from a commit-reveal between the players
(INV-NET-009), so the validator can re-simulate a match no relay, host or peer could forge (ADR 0020 follow-ups E, F).

## Done when

- [x] Per-match Ed25519 seat keys (sim side); binding the public keys to the account seat ticket in the room is T-527
- [x] Replay chunks signed by their author; `signatures` filled
- [x] Seed = hash of every player's revealed nonce (pure functions and replay fields; exchanging the commitments before
      launch is the shell's, T-528)
- [x] Validator checks signatures and the seed before re-simulating (key binding: T-527)

## Questions

## Attempt log

### Attempt 1 (2026-11-30, re-analyst, Opus)

- **Built:** `packages/sim/src/net/integrity.rs` (seat keys, `start_digest` match id, `chunk_message`, verify,
  commitment, `seed_from_reveals`, `check_seed`; `ed25519-dalek` 3.0, because 2.2 pulls `curve25519-dalek` 4.1.3 and RUSTSEC-2026-0620), `ReplaySeat` and `ReplayHeader.seats`, replay
  format version 3 (`start.seats`, root `signatures: { scheme, matchId }`, per-seat chunk signatures), recorder
  `set_signer` / `add_signature` / `sign_end` / `signature`, `NetSession::start_recording` seat checks and
  `recorder_mut`, `packages/sim/src/report.rs` (`MASERequestScore` fields), the C-ABI in `packages/sim/src/ffi/replay.rs`,
  and in the validator: seat and signature decoding, `integrity_checks`, reasons 15 to 20, `validate_ranked`, the
  `botzin_validator_validate_ranked` export, `Outcome.signed/round/bots_per_client/seats` (`SeatFacts`, with
  `fired` tracked per re-simulated tick by `NativeEngine`). The setup check ignores CPU seats (not replay clients).
- **Oracle:** `cargo test -p botzin-sim net::replay` 9 passed (new: signed byte-equal export, forged signatures,
  seed and seat checks, signing allocates nothing); `cargo test -p botzin-validator` 14 passed (new: a fully signed
  replay validates ranked and reports the seat facts; one changed input byte → `DigestMismatch`, a changed digest →
  `BadSignature`; another seat's key → `WrongSigner`; missing → `MissingSignature`; changed reveal →
  `CommitmentMismatch`; a new nonce or another seed → `SeedMismatch`; unsigned ranked → `Unsigned`). Whole
  `botzin-sim` lib 500 passed (GOLDEN_HASH_10000 unchanged); `botzin-sim-derive` row C tamper set unchanged and
  passing against a freshly built `packages/sim/dist/botzin_sim.wasm`.
- **What T-528 must call** (C-ABI, `packages/sim/src/ffi/replay.rs` module docs): before launch per human seat draw a
  32-byte secret and nonce, publish `botzin_seat_public_key` and `botzin_seed_commitment`, reveal after every
  commitment, check with `botzin_seed_reveal` (seed → setup `seed`); after `botzin_net_create`:
  `botzin_net_start_replay(handle, headerJson, maxTicks, maxRuns)` then `botzin_net_replay_signer(handle, secret)`;
  each step, for every whole chunk ≤ the confirmed tick, `botzin_net_replay_signature(handle, local, tick, out)` and
  send it; on receipt `botzin_net_replay_add_signature(handle, client, tick, sig)` (21 = retry after the next step,
  23 = forged → dispute); at the verdict `botzin_net_replay_sign_end`, exchange the tail signature at
  `botzin_net_replay_tick`, then `botzin_net_export_replay` and read `botzin_net_outgoing_ptr/len`.
  `botzin_net_replay_match_id` gives the id for the directory.
- **Open:** replays do not record departures yet, so a re-simulated `dropped` is always false and a match with a
  departure would fail its hash; `NetMessage` does not carry signatures (T-528 ferries them, or a later sim task adds
  them to the envelope); `WasmEngine` (host) reports no seat facts; the `.wasm` entry exposes the facts in the report
  line only.
