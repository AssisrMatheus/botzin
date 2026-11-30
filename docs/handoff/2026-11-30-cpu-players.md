# CPU players

Rooms can hold CPU players: seats the simulation plays by itself through a deterministic behaviour tree, at Novice, Advanced and Pro (owner request, 2026-11-30; [ADR 0061](../adr/0061-cpu-players-behaviour-tree.md), [the spec](../specs/game/cpu-players.md); parent T-518, children T-519 to T-522, all validated).

## What landed

- **Engine and seat (T-519, `3715d42d`).** `packages/sim/src/cpu/`: a generic arena behaviour tree (reactive stateless composites, a utility selector, draft rollback), a lazy blackboard, a plan and an executor, all CPU memory in `MatchState.cpus`. A CPU seat is a client with `ClientSetup.cpu`; the simulation computes its `ClientInput` on every peer, drops outside inputs for it, and the net session seats people only. Loadouts are rolled in `start_match` from the match seed.
- **Rooms and the Add CPU card (T-520, `ab6aa732`).** `cpus` in the directory snapshot, the host-only `cpu` operation, as many CPUs per team as it has free slots, the roster card with Novice, Advanced and Pro, the launch roster.
- **Difficulties (T-521, `e4708a2b`, levers `29039677`).** Three trees from shared leaves, one tuning table each: weapon roles from datablock fields, a per-turn reach table at power steps of 5, goals first then shots, intentions across turns with a tolerance re-check, care packages, turn-time planning. Novice and Advanced roll generation 1 in every room. The `cpu` lever group edits the tables in a local debug match.
- **Match shell (T-522, `22ab7809`).** Link seats are people only, a lone person with CPUs plays a local match, the warm-up and bot models use the rolled loadouts, the HUD hides the local controls on a CPU's turn. New e2e case `dev:cpu-match`.

## Evidence

- `work/runs/29039677-3549b91f34110e5e/cargo-test-sim.result`: 496 library tests and every integration suite pass, including the tournament (Pro beat Advanced in 15 of 20 matches, Advanced beat Novice in 17 of 20, every match reached a verdict) and the golden CPU-match digest.
- `work/runs/29039677-3549b91f34110e5e/e2e-cpu-match.result`: PASS 7/7 on the real GPU (nvidia).
- The validator's three determinism mutations each failed a test (a selector that keeps a rejected branch's draw, `cpus` left out of the snapshot copy, outside CPU inputs kept).

## Not done, not checked

- The room directory worker deploys with the client in the same workflow on a push to `main`; the deployed worker was not checked after the push.
- No networked match with several people and CPUs was played in browsers; the two-peer agreement is a simulation test and the link-seat rule has unit tests.
- No owner playtest of how human the three difficulties feel; the tuning tables are the place to adjust (`packages/sim/src/cpu/tuning.rs`, the `cpu` levers).
- The `dev:cpu-match` e2e filters the `[ui-sdk] Meter has no accessible name` console warning, which other e2e cases have failed on since 2026-11-28; the warning itself is not fixed.

## Next

1. Check the deployed room accepts the `cpu` operation after the release.
2. Play a room of two people and two CPUs over the relay and over P2P.
3. Owner review of the three difficulties, then tune.
