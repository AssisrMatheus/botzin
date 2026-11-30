# T-526: Signed inputs and commit-reveal seed for ranked matches

- **Goal:** G4
- **Agent:** re-architect
- **Oracle:** `cargo test -p botzin-sim net::replay` and `cargo test -p botzin-validator`: a replay whose every input
  chunk carries its author's Ed25519 signature validates; one changed input byte, a chunk signed by another seat, or a
  seed that does not match the revealed commitments fails with its own reason
- **Attempts:** 0/3
- **Depends on:** none

## Objective

Ranked matches carry inputs signed by their author (INV-NET-007) and a seed from a commit-reveal between the players
(INV-NET-009), so the validator can re-simulate a match no relay, host or peer could forge (ADR 0020 follow-ups E, F).

## Done when

- [ ] Per-match Ed25519 seat keys, public keys bound to the account seat ticket in the room (T-527)
- [ ] Replay chunks signed by their author; `signatures` filled
- [ ] Seed = hash of every player's revealed nonce, commitments exchanged before launch
- [ ] Validator checks signatures, key binding and the seed before re-simulating

## Questions

## Attempt log
