# T-186: Decouple client-only state (the camera first) from the simulation

- **Goal:** G3, G4
- **Agent:** re-architect
- **Oracle:** PASS when an ADR, accepted by the owner, states (1) the rule for what may leave the simulation and what
  must stay; (2) an inventory of today's sim-side state, each item marked as sim (with the reason it must stay) or
  client-only (with the reason it may leave); and (3) the camera's split: the acting player's camera on the client at
  the frame rate, and what of it, if anything, the sim must still hold or receive. Then follow-up implementation tasks
  are filed, each with its own oracle. Each moved item keeps `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 twice,
  `e2e/waiting-camera.ts` and the completion line green, and every replay, determinism and rollback test unchanged.
- **Attempts:** 0/3
- **Depends on:** after the MVP (owner); T-182, INV-PLATFORM-007

## Objective

State that only the player's own view and presentation needs keeps out of the fixed-tick simulation, so that it runs at
the frame rate with no tick latency, while everything replay, anti-cheat, validation, signing and rollback need stays in
the sim.

## Done when

- [ ] ADR: the rule, the inventory (sim / client-only, with reasons) and the camera's split, accepted by the owner
- [ ] Follow-up implementation tasks filed, each with an oracle
- [ ] Replay, determinism and rollback tests unchanged by the decision (listed in the ADR)

## Notes / evidence

- **Owner request (2026-11-09), after the MVP:** decouple from the sim what it does not need. The camera is the first
  example, not the only one. It is this user's own view, and it should not update at the 31 Hz tick: even
  interpolated, that adds sluggish movement. The exception is mirror mode, where a waiting player watches the other
  player's turn (T-177, T-178: the waiting client's server-scripted orbit, `game.cs:523`, `850-864`). The same may hold
  for other client-only, unimportant state, effects and events.
- **Owner constraint:** be careful what leaves. The sim must stay replayable for anti-cheat, validated, signed and
  synced over the network: this is a rollback-netcode game (`invariants/networking.md`).
- Things to weigh: anything the original runs server-side that changes the outcome stays (the aim the shot is fired
  with, for example: what does the fire command read from the camera or head?); the waiting client's orbit; inputs the
  sim needs from the camera (yaw sent as input, not read from a client camera); INV-PLATFORM-007 for what stays in the
  sim and is drawn.

## Questions

## Attempt log
