# T-367: Versions on the wire: hello, room settings, start record, replay header

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** The MVP e2e harness with two pages on the same versions plays as before; a test double that changes one peer's client version makes the joiner reload into the match's client, and a peer that still differs is refused before tick 0 with a logged reason; replay headers carry the three versions (unit test of the encoder)
- **Attempts:** 0/3
- **Depends on:** T-366
- **Parent:** T-360

## Objective

Peers exchange the match's sim, client and assets versions, and a peer that differs reloads or is refused before tick 0.

## Done when

- [ ] `hello` and room settings carry `Versions`
- [ ] The start record carries the sim release id and the match's client and assets versions once the ADR 0020 start record exists; until then, the room settings carry them
- [ ] Replay header fields
- [ ] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`versions.md`](../../specs/release/versions.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `packages/transport/`, `packages/relay-transport/` (message fields only), `apps/game/src/scenes/match/net/` once T-370 moves it.
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log
