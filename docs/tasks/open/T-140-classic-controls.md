# T-140: Controls as the original binds them

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `docs/research/controls.md` lists every in-match binding the MVP needs (move, turn/aim, jump, charge and fire, weapon pitch, camera, any others the bot and weapon use) from `work/scripts/decompiled/base/client/default.bind.cs`, `actionMap.cs` and the scripts they call, cited; (2) the shell turns those keys and mouse into sim inputs on the Move lattice (T-133), unit-tested per binding; (3) a headless sim test drives the bot with recorded input frames for each binding and asserts the documented effect (moves, turns, aims, jumps, fires); (4) in the dev app, `agent-browser` presses each key and reads the snapshot change (eval, no gameplay judgement by eye); (5) `test:e2e` and the completion line pass.
- **Attempts:** 0/3
- **Depends on:** T-133

## Objective

A player can move, aim, jump, charge and fire with the original's keys and mouse; today the shell sends only the trigger (`apps/game/src/match/input-source.ts`).

## Done when

- [ ] Every oracle item passes

## Notes / evidence

MVP push (owner, 2026-11-07): one map, one bot, one weapon, Classic preset, plays and sounds like the original,
roughly similar UI, no lobby. Validate from the code (AGENTS.md); a played browser match only as the final milestone.

## Questions

## Attempt log
