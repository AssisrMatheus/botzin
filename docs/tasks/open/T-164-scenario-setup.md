# T-164: Match scenarios: set spawns, facing, wind and starting round to reproduce a situation

- **Goal:** G2 (dev tooling for reproducible checks)
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. **A scenario overrides the match setup in dev and debug builds only** (INV-LEVERS-001; a production build contains none of it, checked by the existing production e2e pass): per bot, the spawn position and facing (yaw, and pitch if the sim stores it); the wind (direction and speed, or the sim's wind state, held for the match or from a given turn); the starting round number, turn client and turn bot; and the other values a repro needs that the sim already holds at match start (health, ammo, score, the rng seed). Every value is optional; an absent value keeps the ported rule.
  2. **Reached in two ways:** a URL parameter (`?scenario=` with a compact JSON or a name of a file under a dev route, e.g. `apps/game/scenarios/<name>.json`) and a debug console command (INV-LEVERS-002: `window.botzin...`, never by clicking) that applies a scenario and restarts the match. Both are documented in `docs/architecture/levers.md` or a new `docs/architecture/scenarios.md`, with examples for "two bots facing each other 40 m apart, no wind, round 3".
  3. **Deterministic and shared:** the scenario is applied in the Rust sim at setup (not patched in the renderer), it is part of the hashed setup, both peers of a URL relay match use the same one (the share URL keeps it), and equal scenarios give equal state hashes. `GOLDEN_HASH_10000` is unchanged when no scenario is given.
  4. **Tests:** cargo tests in `packages/sim` for each override (spawn, facing, wind, round, turn order) and for "no scenario = today's setup"; a Bun test for parsing and validation (bad values are refused with a message, not silently clamped); one e2e case that opens a scenario URL and reads the positions, facing, wind and round back from the snapshot.
  5. Narrow checks while iterating; `test:e2e`, `test:classic` 10/10 and the completion line once at the end.
- **Attempts:** 0/3
- **Depends on:** T-159, T-156

## Objective

The owner wants (2026-11-08) full control of a match's starting state, so a situation can be reproduced exactly: each bot's spawn point and facing, the wind, the starting round and the rest. It serves the parity captures (T-154 matched the original's spawn only to 7.2 m by trying seeds), the milestone (T-153) and bug repros.

## Done when

- [ ] Oracle items 1-5

## Notes / evidence

- **Today:** `?seed=` (`apps/game/src/shell/Game.tsx:86`) picks the spawn and wind through the ported rules; `?bots=` (T-159) and `?difficulty=` (T-156) are the other setup parameters, following the same pattern (`match/bot-count.ts`, `match/difficulty.ts`).
- **Not a rule of the original:** a scenario is a dev override. It never changes a ported rule's code path when absent, and the ported rule stays the default.

## Questions

## Attempt log
