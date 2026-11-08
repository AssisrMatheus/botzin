# T-156: The original's NOVICE, ADVANCED and PRO rooms, selected by URL parameter

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. `docs/research/match-rules.md` gains cited rows for the room or mission type. The source is the orchestrator's lookup of 2026-11-07, re-verified:
     - the three rooms come from `openServerList(1|2|3)` (`client/ui/mainMenuGui.gui:26-70`, labels NOVICE, ADVANCED, PRO), through `$Server::MissionType` (`main.cs:436-438`)
     - the trajectory aid base is 1.0, 0.5 and 0.0, with the player value `base + IQMod - 1` clamped between `base` and 1 (`server/game.cs:414-432`, `SetMaxTrajectory`, `client/game.cs:61-74`)
     - all three rooms are generation 1, which filters items (`server/clientConnection.cs:116`) and missions (`server/gamelobby.cs:5-9`, `:92`)
     - which rules do not depend on the room (wind, timers, damage, ammo)
     - Bot01's IQMod without a profile
  2. `?difficulty=novice|advanced|pro` selects mission type 1, 2 or 3, using the original's names (owner, 2026-11-07). With no parameter the match is NOVICE (owner, 2026-11-07). Any UI text uses the original's labels. Every peer of a URL match uses the same value, and it is part of the match setup and its hash. The sim applies each room's rules (the trajectory ceiling and the generation filter on items), deterministically, with a named cargo test per rule. `GOLDEN_HASH_10000` changes only with a stated reason.
  3. The trajectory aid (`GuiTrajectoryHud`, `bz-rtti.txt:136`) is recovered from the binary with REA: what it draws, how far along the path, its look, and its toggle key (`controls.ts:123`, `:193`, `:277` already capture it). It is drawn by the Classic HUD, up to the room's ceiling, GPU-first, and its parameters are levers. A Bun test checks the drawn path against the sim's flight for the same aim and charge.
  4. Frames for each difficulty with the aid shown are saved as PNG under `work/t-156/` for orchestrator inspection. One e2e check opens each difficulty's URL and reads the trajectory ceiling from the snapshot. `test:e2e`, `test:classic` 10/10 and the completion line all pass.
- **Attempts:** 0/3
- **Depends on:** T-144, T-145

## Objective

The owner requires (2026-11-07, `requirements.md` "Difficulty") that the MVP has the original's three difficulties, selected by URL. In the original they are separate rooms, not a lobby setting.

## Done when

- [ ] Oracle items 1-4

## Notes / evidence

- **Port today:** `content.mvp.json:477` has `baseTrajectoryByMissionType [1, 0.5, 0]`, unused. `render.rs:263-265` has `max_trajectory: 0.0`. `MatchSetup` (`match-setup.ts:11-22`) has no room. The no-lobby defaults are the same in every room.
- **No-room default in the original:** `"Any"` (`main.cs:319`) gives aid 0 and generation 0. The owner chose NOVICE as the default instead.
- **Room 888 (generation 2):** out of MVP scope.

## Questions

## Attempt log
