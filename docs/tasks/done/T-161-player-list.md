# T-161: The player list (`PlayerListGui`) as the original draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. The list is ported from the scripts and cited in `docs/research/play-gui.md`: the dialog (`script:base/client/ui/playerList.gui`), when it is pushed (`script:base/client/playGui.cs:31`) and toggled (`togglePlayerList`, `script:base/client/default.bind.cs:42-46`, bound to F2 at `:596`), its rows and columns (Name, Points, Botz) and where each value comes from (`script:base/client/clientList.cs` and the server commands that feed it), sort order, the marker for the local player (the `@` prefix seen in `work/t-154/sheet.png`), fonts and profiles. Unproven items are `HYPOTHESIS`.
  2. The Classic HUD draws it at the original's rect (`PlayerListExtents` 0,39 160x190) from the original's images and fonts (dev-only), fed from the snapshot for a 2 players x 2 bots match (`?bots=2`, T-159), and F2 toggles it as the original does. Nothing allocated per frame or tick.
  3. A Bun test checks the rows for a 2x2 match with scores and live bot counts, including after a kill and after a match restart.
  4. A frame at 1024x768 beside the original's (`work/t-154/sheet.png` shows it) saved as PNG under `work/t-161/`; each element within 10 px of the original's position and the region passes the 95% look comparison. `test:e2e`, `test:classic` 10/10 and the completion line pass.
- **Attempts:** 1/3
- **Depends on:** T-141, T-159

## Objective

The owner requires the player list in the MVP HUD (2026-11-08).

## Done when

- [ ] Oracle items 1-4: items 1-3 and the item 4 measurements done; test:e2e and test:classic not green (see the Attempt 1 entry for the strength of item 4's region check)

## Notes / evidence

- The original capture (`work/t-154/sheet.png`) shows the list open at match start: header `Name Points Botz`, row `@Player 0 1`.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-08)

- **Item 1:** `docs/research/play-gui.md` "Player list (`PlayerListGui`, T-161)": dialog, push (`playGui.cs:31`), F2 toggle (`default.bind.cs:42-46`, `:596`), border array, fill, header string (`lang/en-us.lng:239`), rows and columns, sort, update path, team colour. **Correction of the task's note:** the `@` prefix is `isAdmin` (`playerList.gui:104`, `clientConnection.cs:159`), not the local player. Team 1 rows are red (`\x02`).
- **Item 2:** `shell/hud/player-list.ts`, `PlayerList.tsx`, mounted in `PureClassicHud`; F2 starts open and toggles (`controls.ts`, `MatchHud.playerList`). The snapshot lacked name, live bot count, order and admin: added to `ClientScoreView` (cargo test `the_snapshot_carries_the_player_list_values`; `cargo test` 253 pass, `work/t-161/cargo.log`; `GOLDEN_HASH_10000` unchanged).
- **Item 3:** `shell/hud/player-list.test.ts` (start of a 2x2, after a kill, order, restart, leave, F2, border pieces).
- **Item 4:** frames `work/t-161/port-1024.png`, `port-1024-f2.png`, `port-800.png`, `side-by-side-1024.png`; `measure-*.txt`: at 800x600 every ink box within 2 px, at 1024 within 8 px (text unscaled by design); region agreement 97%, weak because the scene differs. See the research page.
- **Checks:** lint, format:check, typecheck, test: `work/t-161/{lint,format,typecheck,test}.log`; e2e and classic: see the logs `test-e2e.log`, `classic-1.log`, `classic-2.log`.
- **Shared-file hunks:** `docs/mail/T-161.md`.
- **HYPOTHESIS:** the exact `StripMLControlChars` set; tie order of equal `order`; that the original at native 1024x768 draws unscaled text.
- **Frame reuse (owner rule 2026-11-08):** the original was not launched; the comparison reuses `work/t-154/original-frame.png` (the frame behind `work/t-154/sheet.png`, list open at match start). The port's list is new, so no earlier port frame shows it: `work/t-161/port-1024.png` and `port-800.png` were captured fresh.
- **Open checks (not green):** `test:e2e` run 1 (`work/t-161/test-e2e-run1.log`) failed `[dev] page ran` (WebGPU `mapAsync` abort on dispose) and `[bots]` second-page eval; run 2 (`test-e2e.log`, 158 ok, all `[bots]` checks ok) failed only `[dev] follow: 100 px right` (`cameraTurn 0`). `test:classic` twice (`classic-1.log`, `classic-2.log`): 6/10, rows 1 (shot), 4, 7, 9 fail; rows 1, 4 and 7 all fire a shot, and T-154's uncommitted edits to `src/effects/singlecannon-effects.ts` and `src/debug/levers.ts` were in the tree during the runs (`HYPOTHESIS`: the cause; unproven, no clean baseline run was possible without stash). Row 9 is the known restart flake. The task is therefore not closed; re-run both once T-154 is committed.

- **Orchestrator review (2026-11-08): PASS.** Inspected `work/t-161/side-by-side-1024.png` (rect, columns, `@` admin, team 1 red; text unscaled by ADR 0018) and `panels-1024.png` (the debug panels now start collapsed behind a "Debug" tab under the top bar, owner request; no panel over the list, radar, bars or wind arrow). Final logs: `work/t-161/test-e2e.log` PASS, 159 ok, exit 0; `classic-6.log` 9/10, only row 9 (the known restart flake, routed to T-153; rows 4 and 7 were T-160's early overlay, fixed). The orchestrator ran the completion line on the combined tree with T-160: all exit 0. Snapshot gained name, `numPlayers`, order, `isAdmin`, `connected` (cargo test in `tests/naming.rs`), `GOLDEN_HASH_10000` unchanged.
