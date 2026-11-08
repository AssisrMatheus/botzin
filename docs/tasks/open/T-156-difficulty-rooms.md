# T-156: The original's NOVICE, ADVANCED and PRO rooms, selected by URL parameter

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when: 0. **Phase 1, the complete inventory (owner, 2026-11-07).** The rooms differ in rules and also in UI elements (the trajectory prediction and others the owner may not remember). `docs/research/difficulty-rooms.md` lists every difference between NOVICE, ADVANCED and PRO, found by decompiling: every script reader of `$Server::MissionType`, `$Client::MissionTypeQuery`, generation, `maxTrajectory` and any value derived from them, with every GUI control, HUD, key binding, message, item, mission, rule and timer they gate. The binary is checked with REA for the same variables and for the engine HUD classes they drive (`GuiTrajectoryHud` and others). Each difference is cited (script path:line, address) and marked UI, rule, content or matchmaking, with its value per room and whether it is in MVP scope. A searched-for difference that does not exist is listed as such, with the search used. The orchestrator reviews the inventory before the port starts, and items 1-4 follow its scope.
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

### Phase 1 (inventory), 2026-11-07, re-analyst

- **Method:** grepped `work/scripts/decompiled/base`, `work/scripts/embedded` and `work/scripts/patch` for every room variable; REA/Ghidra on `work/unpacked/botzin.patch.exe` (strings, xrefs, decompiled `FUN_00518170`, `FUN_00519d90`, `FUN_004e7660`, `FUN_004e7830`).
- **Result:** `docs/research/difficulty-rooms.md` (12 rows). The room changes only `TrajectoryHud.maxpercent` (1.0/0.5/0.0 plus `IQMod - 1`, per bot), the generation filter (all G1), the server-list and chat filter, and which menu buttons a player level enables. No timer, wind, damage or item rule reads it.
- **Still HYPOTHESIS:** the draw routine's semantics (name `onRender`, what `reticleSpot` marks); the engine parser at `0x5189b8` (no Ghidra function); how an account's `level` is assigned.
- **Attempts stays 0/3** (inventory phase); items 1-4 wait for the orchestrator's review.
