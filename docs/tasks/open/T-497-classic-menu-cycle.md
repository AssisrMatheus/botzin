# T-497: Two-player menu and replay validation

- **Goal:** G2–G4
- **Agent:** re-architect
- **Oracle:** Two independent browsers complete two successive matches and verify settings, post-match and cleanup in English and Portuguese.
- **Attempts:** 0/3
- **Depends on:** T-495 and T-496

## Objective

Two-player menu and replay validation for the original-menu milestone.

## Done when

- [ ] Two independent browsers complete two successive matches and verify settings, post-match and cleanup in English and Portuguese.

## Attempt log

Opened 2026-11-24.

### Validation (2026-11-24, claude/opus-5.5 re-architect) - FAIL

Scope: T-491..T-497 as they stand in the shared checkout (uncommitted, HEAD `db260842`). No GPU run was started; the parent's final GUI run (`work/runs/db260842-165c025ec5c8f344/classic-menu-cycle.log`, started 12:02 EST, no `.result` yet) was left alone.

- **Citations.** `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 7059 citations in 1449 files, 426 Covers entries, 0 broken`. `apps/game/e2e/classic-menu.ts` cites `docs/specs/ui/classic-menu.md#match-return`. The UI spec is `Partial`. The spec's lobby top-bar rule (Avatar, Options, Credits and Help disabled, `client/gamelobby.cs:23-26`) matches the port frames.
- **Oracle.**
  - `classic-directory-browsers`: the newest PASS is `db260842-8855dcba27354057` (17:02Z, `PASS independent directory admission, versioned encrypted match transport and same-room return`). That record is **stale**: the current key is `db260842-efb2ce94ee510d21`. Six of the ten records for this suite are `exit 1` with an empty summary. That harness drives `window.room.*` rather than the GUI.
  - `classic-menu-cycle`: there is no `.result` record for any key.
  - The T-497 oracle is not met even if the harness passes, because `classic-menu.ts` does not check the following:
    1. Only the English host exits and sees results. The Portuguese guest's post-match screen is neither checked nor captured.
    2. Settings: only Wind is propagated and checked. Botz, Time and Map are not.
    3. Cleanup: no leave, close-room, directory-removal or membership-expiry step exists.
    4. Each round ends with the host's Esc → Exit level → Yes, not a match end. Results are accepted on the text `Results` alone, with no row or score check.
    5. The two `verify(true, …)` lines are tautological. They are acceptable only because an `until` precedes them, but they prove nothing themselves.
- **Frames.** I viewed `work/classic-menu-cycle/{room-en,room-br,match-2,results-1,results-2}.png` (12:00–12:01 EST, earlier run) and the original's `work/original-lobby-flow/en/{16-room,38-abandon}.png`.
  - **Results.** In both rounds, results is a clipped grey strip about 15 px tall at y≈170 over the live match (`Results` / `Player… 0 - 0` cut off). The rows are unreadable, and the panel is not the original's results GUI. This is a **blocker**.
  - **Match HUD.** The scoreboard and the nameplates show `Player.1`/`@Player` and `Player (1)`, not the room nicks `Guest-54529e`/`Visitante-2cc232`. The timer reads `00 s` while play is running, and a `Debug` button sits over the HUD.
  - **Room, both locales.** Several elements differ from the original's room frame:
    - Internal IDs leak: `Bot01Shape` is shown instead of the original's `G1 BABYBOY`, and `world_1` instead of `Brave River`.
    - The map preview is black.
    - The shop is a tile grid. The original uses list rows with a stat line and a scrollbar.
    - The avatar is a flat 2D face, not the 3D model.
    - The nav buttons lack the original's icons.
    - Values are formatted differently: `1` instead of `x1`, and `15 s` instead of `15`.
    - Roster rows lack the ranking and status line.
    - The chat has no `Welcome <nick>.` line.
  - **Room, Portuguese only.** The spinner arrow buttons are blank. The `AVATAR` header is overprinted by the bot selector. The item `AssaultPistol` is untranslated, while English shows `G2 ASSAULT PISTOL`.
  - Without a numeric score, these differences are far outside the 95% look rule. Some of them, such as leaked IDs and untranslated text, are "what is drawn" and must be exact.
- **Per task.**
  - **T-492:** The research note cites a v1.17 MASE login, a mission start and a restart (`work/openmase-local/evidence/openmase.log`, console lines 153–410) and the preserved offline launch (`console-offline.log`, `offline-02-main-menu.png`). It is plausibly PASS on the recorded evidence. I did not relaunch it.
    - Minor: `launch-client.sh` and `test-connection.py` are a POSIX shell script and Python under `work/`. They are repeated tools, so a tool under `tooling/` belongs to release work (INV-PLATFORM-005; `tooling-scripts.md`). The Xvfb driver also departs from the real-display Proton rule.
  - **T-493:** 44 English frames and 29 Portuguese files exist, plus `events.txt`, and `original-lobby-flow.md` contains 3 Mermaid blocks. The guest-join, populated-row and multiplayer-results branches are source-only (no live peer). That is acceptable as `HYPOTHESIS`-labelled scope, but it means the port's results screen has no runtime reference frame.
  - **T-494 and T-495:** Their unit oracles were not re-run here. Each has no Attempt log beyond "continues", so neither is ready for validation.
  - **T-496:** Its PASS records are stale for the current tree, so the suite must be re-run on the final key.
- **Diff.** No oracle tampering found. The harnesses are new and untracked, so this is not a worker editing its own judged oracle.
- **Verdict.** **FAIL.** Release requires all of the following:
  1. The results screen is the original's results GUI with readable rows, captured for **both** browsers, in English and Portuguese.
  2. Match nicks come from the room roster, and the round timer counts during play.
  3. The room shows display names (bot name, map name) and a map preview. Portuguese has the arrows and item names, with no header overlap.
  4. The harness checks Botz, Time and Map propagation, checks guest results, and adds a cleanup step: the guest leaves, the host closes the room, and the room is gone from the directory.
  5. A `classic-menu-cycle` and a `classic-directory-browsers` PASS record exist on one final key.
  6. T-494 and T-495 report their oracles.
  7. A frame comparison of the port room against `16-room.png` uses the cell rule, or the owner explicitly accepts the layout deviations.

### Correction and two-player run

The menu now reads the new WASM snapshot before sending a settings change. Both browsers verified wind, bot count, turn time and mission changes. The full-size results panel draws a heading, the two guest names, points, enemies, bonus and credits inside the original 430 × 270 scroll area. The EN and PT-BR clients checked more than 200 visible pixels of height and both score rows after each of two rounds. Both clients then left and verified removal of the room. [Run record](../../../work/runs/db260842-617698aa2a88e080/classic-menu-results.result) · [Screenshots and test command](../../specs/ui/classic-menu.md#two-player-acceptance).

A subsequent two-profile run bought and deleted a guided missile at zero credits, switched the host's team, waited for a positive turn clock on both clients, sent gameplay input and completed two rounds with no desync. Both clients rendered the score rows after Esc and removed the room after replay. [Recorded result](../../../work/runs/db260842-6de94756379daed8/classic-menu-cycle.result). The room comparison initially failed 16 of 192 unmasked cells; the largest differences landed in the server broadcast, roster, inventory and model preview. [Cell report](../../../work/classic-room-cells.log).

### Validation 2 (2026-11-24, claude/opus-5.5 re-architect) - functional PASS, visual FAIL

Re-review after the fixes. I made no source edits and started no GPU runs.

- **Oracle (functional).** `work/runs/db260842-6d71b7dcf3060390/classic-menu-cycle.result`: `PASS classic-menu`, exit 0, 17:26:59–17:27:35Z, both sessions `ADAPTER [real] nvidia/ampere`, `high=false`. The log's lines are:
  - A new guest bought and removed a guided missile with zero credits.
  - Both browsers share wind, map, bot count and turn time, with a loaded mission banner.
  - Rounds 1 and 2 were played by distinct clients with confirmed ticks and no desync, and each round returned both players to the room.
  - Both clients left, and the room disappeared from discovery.
- **Harness changes I checked** (`apps/game/e2e/classic-menu.ts`):
  - The settings check now covers Wind, the map through the mission image `src` (lines 212 and 195), turn time `18` and bots `X2`, all read on the Portuguese guest.
  - Both result screens must have a dialog taller than 200 px with exactly 2 `tbody` rows, containing `Guest-` and `Visitante-`.
  - Cleanup (`Voltar`/`Back`) and the room's removal from the directory are checked.
  - Each round requires 12 or more confirmed ticks after Space+W input on each page.
- **Functional findings from validation 1.** Items 1, 2 (nicks) and 4 are **corrected**.
- **Validity of the record.** The record is valid for its key only. The tree has moved on: `run-record key` now gives `db260842-d46e2226a32fc98b`. The final batch needs one more `classic-menu-cycle` PASS and one `classic-directory-browsers` PASS on the closing key.
- **Remaining functional notes (not blocking):**
  - Each round still ends with the host's Esc → Exit level → Yes, so the natural time-out or victory path is not covered.
  - The "zero credits" claim is asserted only through the item count. The `$ 0/0` display is visible in `shop-en.png`.
- **Frames viewed:** `room-en`, `room-br`, `shop-en`, `match-1`, `results-1`, `results-2` and `results-br-2` (12:27 EST), compared with the original's `work/original-lobby-flow/en/16-room.png` and `38-abandon.png`.
  - **Corrected:**
    - Room titles: `G1 BABYBOY`, `Brave River` / `Rio Bravo`.
    - The map preview loads.
    - The shop uses list rows with stat lines and a scrollbar, the inventory pages work, and all four item names are translated (`RIFLE DE ASSALTO` …).
    - The avatar is a 3D model.
    - The nav icons and `X2`/`18` are shown.
    - Roster rows show ranking, `waiting...`/`aguardando` and the stats.
    - The room shows `Welcome <nick>.`, and the HUD shows the room nicks.
    - Results are readable in English and Portuguese.
- **Results screen against the original source.**
  - **What matches:** `endGameDlg.gui` puts a 430×270 panel at 175,165. The port's panel sits at about 177,167 to 603,433. `server/game.cs:1427-1436` gives a title in Arial Bold 25 `#B5FF02`, headers in white Arial Bold 14 and rows in Lucida Console 12. The port matches these.
  - **Remaining differences:**
    - (a) The port lays the columns out as an HTML `<table>`. The original uses `<tab:130,190,250,310,370>` after a 5% left margin, which puts the columns at about x≈328/388/448/508. The port's are at about 345/400/473/529, off by 12–25 px.
    - (b) The port adds a `Back`/`Voltar` button. The original dialog has no button: it is a modeless dialog that `PlayGui::onSleep` closes (`client/playGui.cs:47`) when the client leaves the mission. **HYPOTHESIS:** the original returns to the lobby on the server's mission end, not on a click. This changes behaviour, so it needs an owner exception or a fix.
    - (c) The panel fill is flat dark navy. The original uses the `hudfill.png` bitmap with a `ChatHudBorderProfile` border. Confirm from the asset.
- **Remaining visual differences in the room and match:**
  - The Portuguese room's `AVATAR` header is still overprinted by the selector's left arrow (`AVATA◀`).
  - The Send button shows a stray glyph: `! SEND` in English, `E ENVIAR` in Portuguese. The original shows plain `SEND`.
  - The HUD turn clock reads `18 s` in `match-1`, `results-1`, `results-2` and `results-br-2`, at different moments. The original's `TurnClock.setRunning(1)` (`playGui.cs:37-41`) counts down (`04 s` in `38-abandon.png`). **HYPOTHESIS:** the clock is not running.
  - In `match-1` and `results-1` (host, round 1) the HUD weapon bar is empty and the angle and direction fields are blank, while round 2 has them. This is an inconsistent HUD inventory on the first entry from the menu.
  - Per T-495's own log, the single-host room scores 87.34% under the frame rule, below the 95% threshold. The quadrants score 83.8, 86.6, 88.5 and 94.7 (`work/classic-host-compare.log`).
- **T-494.** Its Attempt log reports 41 shop items, ten missions, and suites passing on native and WASM. No run record or test command is cited, so it still needs a command and a record line before closure.
- **T-495.** Seven bilingual DOM checks with 157 assertions; the room is at 87.34%, so its oracle ("verified in both locales at 800×600" under the 95% rule) has **not** passed.
- **Verdict.**
  - **T-497 functional oracle: PASS** on record `6d71b7dcf3060390`, to be re-run on the closing key.
  - **Visual parity (T-495 and the release): FAIL.**
  - To release, close:
    1. The room frame reaches 95% or more in both locales, including the Portuguese `AVATAR` overlap and the Send glyph.
    2. The results columns follow the original tab stops and use the `hudfill` panel.
    3. The added Back button is ported away, or the owner accepts it as an exception.
    4. The turn clock runs.
    5. The round-1 HUD inventory and angle are populated.
    6. T-494 cites its test command and record.
    7. The closing-key records exist.

The Portuguese avatar heading overlap occurs in the live original too. [Original PT-BR room](../../../work/original-lobby-flow/pt/06-host.png) · [Original above browser, same crop](../../../work/pt-selector-check.png). Both use x=65 for the left arrow as authored in `gameLobbyGui.gui:142`. The browser keeps this control position.

The bilingual cycle passed with a visible animated preview, a decreasing clock on both clients, and a screenshot of each seat in each round. The results panel now uses the original tab stops and translucent fill. Esc ends the round for both clients, and the ten-second end delay returns both to the room automatically. Both played again and left an empty directory. [Run record](../../../work/runs/db260842-d7410b14e4e6bc9d/classic-menu-cycle.result).
