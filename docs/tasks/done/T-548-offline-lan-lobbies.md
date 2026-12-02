# T-548: Discover player-hosted LAN lobbies

- **Goal:** G4
- **Agent:** Codex implementation agent
- **Oracle:** Run the companion on an isolated LAN interface, discover a waiting room, admit two independently keyed clients and exchange signaling locally.
- **Attempts:** 1/3

## Objective

Advertise local rooms and connect through a selected HTTPS game host while the network has no internet route. [Contract](../../specs/networking/lobby.md).

## Attempt log

### 2026-12-02

Two guests discovered and joined the room, agreed its private match key and received seats 0 and 1. The local signaling frame crossed WSS.

Independent Codex validation passed. [Integration evidence](../../handoff/2026-12-02-skate-techniques.md).
