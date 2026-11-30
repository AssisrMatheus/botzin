# T-518: CPU players (parent)

- **Goal:** G2, G4
- **Agent:** orchestrator
- **Oracle:** every child passes its oracle and one independent validator pass; a room with one person and one CPU per difficulty plays a match to its verdict (`cargo test -p botzin-sim cpu`)
- **Attempts:** 0/3
- **Depends on:** none

## Objective

Seats the simulation plays by itself, added by the room host, at three difficulties (owner, 2026-11-30; ADR 0061,
[`../../specs/game/cpu-players.md`](../../specs/game/cpu-players.md)).

## Done when

- [ ] T-519: behaviour-tree engine, CPU seat, loadout roll, baseline tree, determinism tests
- [ ] T-520: room directory, client, launch roster and the Add CPU card
- [ ] T-521: Novice, Advanced and Pro trees and behaviours
- [ ] T-522: CPU seats in the match shell (network peers, local match, warm-up loadouts)
- [ ] Independent validator PASS on the batch

## Notes / evidence

The original has no computer opponent (`docs/research/game-rules.md`). Nothing here is ported; ADR 0061 decides it.

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../../architecture/agent-loop.md#attempt-log-entry)).
