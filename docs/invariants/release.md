# Invariants: release versions

> **Status:** Built

The game is released as three versioned things: the simulation, the client (the shell) and the assets. How they are
declared, served and carried: [`../specs/release/versions.md`](../specs/release/versions.md), ADR 0032.

## INV-RELEASE-001: A match runs exactly one sim version

> **Status:** Active · **Decided:** 2026-11-17, owner, from ADR 0032 proposal V1

Every participant in a match (each peer, a player host, a dedicated server, and the validator that re-simulates it)
runs the same sim version. Different sim versions never play together.

## INV-RELEASE-002: A client pins one assets version, and a match requires its client version

> **Status:** Active · **Decided:** 2026-11-17, owner, from ADR 0032 proposal V2, with the owner's clarification the
> same day

- A client build pins exactly one assets version and never runs against another.
- A match requires the client version it is played on. A player who is in a match and opens the game loads that
  client version, and with it that version's assets, whatever version the game would otherwise serve.

## INV-RELEASE-003: A published version is never changed

> **Status:** Active · **Decided:** 2026-11-17, owner, from ADR 0032 proposal V3

Once a sim, client or assets version is published, nothing in it changes. A fix is a new version.
