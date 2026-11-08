# T-168: The on-screen turn messages (center print and bottom print)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. Every message the original prints on screen during a match is ported from the scripts and cited in `docs/research/play-gui.md`: at least the turn start's "get ready" line (`script:base/server/game.cs:224 "centerPrintAll($Str::MsgGameGetReadyMsg SPC getTaggedString($Game::TurnClient.name) @ "!", $Game::TurnStartDelay / 1000.0, "2")"`), the round line (`:220`, `bottomPrintAll(... MsgGameRoundMsg ... RoundNum ... MsgGameRoundOfMsg ... RoundLimit ...)`, DeathMatch only), the end of game (`:1309`, `centerPrintAll("Fim de jogo", $Game::EndDelay / 1000.0)`), and any other `centerPrint`, `bottomPrint` or turn message found by searching every server and client script (for example `:299` `MsgCataclism`, end-of-turn or kill messages). For each: the text (the `$Str::` strings from the language file, `lang/en-us.lng` or the one the MVP uses), when it shows, how long (`%time`), its size (`%size`, `$CenterPrintSizes`), and its look: controls `centerPrintDlg`/`CenterPrintText` and `bottomPrintDlg`/`bottomPrintText` (`script:base/client/ui/playGui.gui:59-116`), their profiles, font and colour (the owner sees yellow or orange text), and `clientCmdCenterPrint`, `clientCmdBottomPrint` and their clear functions (`script:base/client/centerPrint.cs`). Unproven is `HYPOTHESIS`.
  2. The port shows them from the sim's own events (turn start, round, game over and the others), with the same text, timing and look, on both peers, using the original's fonts (dev only). Nothing allocated per frame or tick.
  3. Bun tests check, for a scripted 2 x 2 match, which message shows at each step with which text and for how long, including a replacement before the previous one clears (the script cancels the pending clear).
  4. A frame of each message beside the original's saved as PNG under `work/t-168/` (reuse the original's frames under `work/*/`; a fresh capture only if none shows it), within 10 px and passing the 95% look comparison for the text region. `test:e2e`, `test:classic` 10/10 and the completion line pass.
- **Attempts:** 1/3
- **Depends on:** T-141, T-159

## Objective

The owner reports (2026-11-08) that in the original a yellow or orange message shows on screen before the player can control the bot, and asks for every such message before and after a turn.

## Done when

- [x] Oracle item 1 (`docs/research/play-gui.md`, "Center and bottom print")
- [x] Oracle item 2 (`center-print.ts`, `CenterPrint.tsx`, port frames `work/t-168/port-*.png`)
- [x] Oracle item 3 (`center-print.test.ts`)
- [x] Oracle item 4: original captured (`work/t-168/orig-keep/`, `capture_orig.py`), `side-by-side-800.png`, vertical 0-1 px, horizontal 7 px, 95% at the 10 px tolerance; `test:e2e` PASS, `test:classic` 10/10; the completion line fails only on T-166's and T-167's files (coordinator: not to be chased)

## Notes / evidence

- Orchestrator lookup: the server calls are `game.cs:220` (round), `:224` (get ready, for `TurnStartDelay`), `:299` (`MsgCataclism`), `:1309` ("Fim de jogo"); the client side is `base/client/centerPrint.cs`.

## Questions

## Attempt log

### Attempt 1 (re-analyst, Sonnet)

- Done: scripts read and cited; messages (Get Ready, Row n of N, Fim de jogo; Cataclysm never) ported from the sim's turnNum change and gameOver event, timing by simMs; `.fnf` Impact Bold Italic 80 drawn with its baked orange gradient; tests 5 files pass; `test:e2e` PASS (`work/t-168/e2e.log`), `test:classic` 10/10 (`work/t-168/classic.log`).
- Open: original-side frame (needs a Proton capture at the turn start, `flock work/.proton.lock`); completion line (`work/t-168/completion*.log`) fails only on others' work: clippy float_cmp in `packages/sim/src/player_move.rs` and tests (T-166), `camera-rig.ts` sort-modules (T-167), prettier on `docs/research/camera.md` and `match-rules.md`, and `match-driver.test.ts:157` (bot health, likely T-166's sim change).
- HYPOTHESES: `\n` in `MsgGameGetReadyMsg` is a line break; ` of` keeps its leading space; stock MLText line layout; no shadow; name text is `nameBase`.
- Attempt 1 follow-up (coordinator-approved Proton capture): the original shows `Get Ready` / `Player!` and `Row N of 56`, no shadow, line break and ` of` confirmed, constant 7 px horizontal offset in the port (cause open, not fitted); details in `docs/research/play-gui.md`. The name of the port's second client (`Player.1`) differs from the original's `Player`.

- **Orchestrator review (2026-11-08): PASS.** Viewed `work/t-168/port-b.png` and the side-by-side: orange Impact Bold Italic, no shadow, line break 102 px in both; vertical within 1 px, a constant 7 px horizontal offset (within the 10 px tolerance), region agreement 96.9-98.4% at the best shift. "Row 1 of 56" (original, one client) against "Row 1 of 28" (port, two clients) is the same rule, `RoundLimit = mFloor(21 * 60 / (avgTurnDelay * InitialNumClients))` (`game.cs:491`). Combined-tree checks by the orchestrator (2026-11-08, with T-166, T-167 and T-168 in the tree): completion line pass, `test:e2e` 165/165, `test:classic` 10/10, `test:e2e:mvp` 7/7 twice (`work/final3-*.log`).
