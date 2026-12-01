# T-536: Ground drop and foot IK on every bot of the roster

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `bun apps/game/e2e/foot-ground.ts --both-feet --bots all` prints, per bot of the roster, `PASS foot-ground`, `PASS foot-ground-sunk` and `PASS foot-ground-both` on a flat, a gentle and a steep spot of two maps
- **Attempts:** 0/3
- **Depends on:** T-535

## Objective

The ground drop and the foot IK work on every playable bot, whose sizes, boxes and rigs differ (owner, 2026-12-01).

## Done when

- [ ] Every bot of `docs/research/bot-roster.md` is measured on at least 6 spots (flat, gentle, steep; two maps) in mode `ik`: each sole within 0.03 m of the drawn ground scaled by nothing typed per bot, no sole under the ground by more than 0.02 m, no inverted knee
- [ ] Leg bones, lengths, sole samples and the collision box are read from each bot's rig and datablock; no per-bot constant in code (a bot whose rig lacks a two-bone leg falls back to the drop, and the task says which)
- [ ] One level-camera frame per bot per spot and a sheet per bot under `work/t-531/roster/`, viewed
- [ ] The specs say how a rig is recognised and what happens without one

## Notes / evidence

## Questions

## Attempt log
