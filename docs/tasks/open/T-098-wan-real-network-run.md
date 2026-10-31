# T-098: Real two-network match (T-018 part B), after the MVP

- **Goal:** G4
- **Agent:** re-analyst, with the owner
- **Oracle:** PASS when one `direct` run with public signaling between this host and a browser on a different network
  that the owner provides plays T-066's full-turn check: both peers' confirmed-tick hash logs are equal (the remote log
  is returned), the HUDs agree, the console is empty, and the selected ICE pair types and RTT p50/p95 are printed.
- **Attempts:** 0/3
- **Depends on:** T-018 (part A, done). Owner: after the MVP (Q12). Needs a WebGPU browser on another network and the
  build served over HTTPS where it can reach it (agents never deploy).

## Objective

Split from T-018 when the owner deferred its part B until after the MVP.

## Done when

- [ ] Real-network run with matching hash logs

## Notes / evidence

`docs/tasks/done/T-018-wan-turn-test.md`, `docs/specs/networking/nat-test.md`.

## Questions

## Attempt log
