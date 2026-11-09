# T-171: Turn messages at the original's size and place, and the HUD's state during flight

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. **Turn messages:** at 1024x768 the original's "Get Ready / Player!" and "Row N of M" are 1.29 times the port's size (354x39 against 274x30; 435x49 against 337x40), the first line 44 px higher (y 184 against 228), and the port's centre 5 to 6 px right (`docs/mail/T-169.md` item 3, frames `work/t-169/frames/sheet-turn.png`). The rule for the size (whether the GUI or font scales with the resolution), the vertical place and the centring (how spaces count) is read from the original's code and GUI files and cited; the port follows it, not a fitted factor. At 1024x768 and 800x600 the port's text boxes are within 2 px of the original's in size and position, and T-168's 7 px horizontal offset is explained or gone.
  2. **HUD in flight:** from the shot until the next turn the port blanks the angle and direction boxes and empties the weapon slots, and prints the weapon name at `nextTurn`, as the original (`docs/mail/T-169.md` item 4, `work/t-169/frames/hud-bottom.png`); the clock pads to two digits (`00 s`). Each rule is cited from the scripts or binary.
  3. Bun tests cover items 1 and 2; port frames beside the original's saved as PNG under `work/t-171/` and viewed, the 95% look comparison passing on the text and HUD regions (reuse `work/t-169/` and `work/t-168/` frames of the original; capture again only if none shows the state); `test:e2e`, `test:classic` 10/10, `test:e2e:mvp` 7/7 and the completion line pass.
- **Attempts:** 2/3
- **Depends on:** T-168, T-169

## Objective

Follow-up of T-169's live capture (`docs/mail/T-169.md` items 3 and 4): the turn messages and the HUD during flight look and behave as the original's. The "Welcome Player" chat box is out of scope (chat is not MVP, owner 2026-11-08).

## Done when

- [x] Oracle item 1 (the 1.29 factor is the 800x600 window stretch; the HUD-scale part moved to T-175 by the owner's answer, 2026-11-09)
- [x] Oracle item 2
- [x] Oracle item 3

## Notes / evidence

- Research: `docs/research/play-gui.md`, "Turn messages: size, place, centring; the HUD in flight (T-171)".
- Item 1 finding: the 1.29 factor is the capture (the original runs at 800x600, `prefs.cs:110`, stretched 1.28 by Proton/Xvfb); at its own 800x600 size and place the port already matched (277x39 against 276x40, vertical 0-1 px). The 7 px offset is `getStrNWidthPrecise` (last glyph overhang) in `GuiMLTextCtrl` centring; fixed in `center-print.ts` (`preciseWidth`, `lineOrigin`).
- Item 2: `botControlled(phase)` blanks the angle and direction boxes, the tray and `MountedName` from `releasing` to the next `starting`; `MountedName` re-arms at the next turn; clock pads to `00`; the degree sign was drawn twice (the bitmap has it), removed from the text.

## Questions

- 2026-11-08: The original runs at 800x600 and its window stretches the whole frame (3D and GUI) to the window size. The port draws the HUD at native size, so at 1024x768 its turn messages and dialogs are smaller than the original's stretched ones. Scale the HUD like the original (box/800), accepting that dialogs then cover more of the scene, or keep native-size HUD? (owner)
  - **Answered by the owner, 2026-11-09:** the Classic preset must look the same as the original at any resolution and DPI. That work is filed as T-175. T-171 commits at native size, and its scale item moves to T-175.

## Attempt log

### Attempt 1 (re-analyst, Sonnet)

- Done: item 1 rule found. The 1.29 factor is the capture: the original lays out at 800x600 and a 1024x768 window shows it stretched 1.28 (`prefs.cs:110`; a native `1024 768` pref copy, `work/t-171/orig1024-turn.png`, shows the same boxes). At 800x600 the port matched already (0-1 px). The 7 px offset is `GFont::getStrNWidthPrecise` (last glyph overhang) in the ML centring; ported (`preciseWidth`, `lineOrigin`), port x 260-535 against the original's 260-536 (`work/t-171/boxes.txt`, `pair-800-turn.png`). Item 2 ported: angle boxes, tray and weapon name blank from `releasing` to the next `starting`, name re-armed at the next turn, clock `00`, doubled degree sign removed; flight frames match (`hud-pair.png`, 98.3% / 96.7%).
- Tried and reverted: scaling the dialogs by box/800 matched the original's 1024 frame (3-4 px mask edge) but covered the bot in the T-130 fire frames and broke Classic row 4; kept ADR 0018 unscaled fonts. Open for the owner: scale the whole HUD as the original's window does.
- Checks: bun tests `src/shell src/match` 183 pass; lint, format, typecheck exit 0 (`work/t-171/completion.log`); `pnpm test` exit 0 (`test.log`); `test:e2e` 0 and `test:e2e:mvp` 0 (run before the scaling revert, `test:e2e*.log`); `test:classic` 8/10 after the revert (`test:classic.log`): row 1 (readback of the shot) and row 3 (bot pose numbers) fail. Not shown to be mine: row 1 also failed before my scaling and both touch the 3D frame, where T-170's uncommitted `match-engine.ts` and `camera-params.ts` change the camera; not isolated (no stash allowed). e2e and mvp were not rerun after the revert.
- Open: oracle item 1 at a 1024 window (needs the owner's HUD-scale decision); item 3 classic 10/10 and a final e2e rerun once T-170 lands.

- **Orchestrator review (2026-11-08): FAIL on item 3, not committed.** Item 1's finding accepted as a lead: the 1.29 factor is the capture's 800x600 to 1024x768 stretch (`prefs.cs:110`), the 7 px offset was the last glyph's overhang (fixed). Item 2 implemented; the angle-box blanking rule is read from the capture only (HYPOTHESIS until cited from the scripts or binary). Open: (a) cite item 2's rules; (b) `test:e2e` and `test:e2e:mvp` re-run after the scaling revert; (c) `test:classic` 8/10 (rows 1 and 3) on the mixed tree: isolate from T-170 (row 1 is T-170's intended camera change); (d) owner question below. The code is in the working tree, uncommitted.

### Attempt 2, phase A (re-analyst, Sonnet)

- Scope: cite item 2's angle/direction blanking rule from the scripts or binary. No `apps/game` file edited (orchestrator's browser suite live); no code diff planned.
- Scripts: `GuiAngleHud` and the clock are engine classes; the scripts only instantiate them (`work/scripts/decompiled/base/client/ui/playGui.gui:202-225`, `axis` 0 and 2; clock `format = "SS"` at `:200`). No script rule blanks the boxes; the script-side evidence for the tray, `MountedName` and `HideInv` is already cited in `docs/research/play-gui.md` (`game.cs:850-864`, `inventory.cs:60-64`, `player.cs:1497-1505`).
- Binary (`work/unpacked/botzin.patch.exe`, Ghidra via REA): strings `GuiAngleHud` 0x72b9b0, RTTI name 0x8fcd90, class rep data at 0x8fcde0-0x8fce04. A table holding the RTTI-locator-like pointer 0x76a410 sits at 0x72b850, its slots are `jmp rel32` thunks (0x402d92... -> 0x4e2d90, 0x44bc00, 0x542xxx ...). The ones decompiled (0x44ea50, 0x44d3b0, 0x44bad0, 0x44bb70) are SimObject/SimGroup-level code, not GuiAngleHud's `onRender`; the table is probably the SimObject-side one. Ghidra has no xrefs to the class-name string (the static init is not analysed), so `GuiAngleHud::onRender` was not found in this attempt.
- Result: the binary rule stays a `HYPOTHESIS` (observation `work/t-169/frames/hud-bottom.png`, the port already matches it, 98.3% / 96.7%). Next lead: from the 0x44xxxx/0x54xxxx thunk targets look for the `onRender` slot whose body calls `GameConnection::getConnectionToServer` and `getControlObject` and `dSprintf`; or a Proton memory read of the control object during flight (needs `flock work/.proton.lock`). Item 2 stays unticked.
- Owner question on HUD scale: unchanged; native-size HUD kept, nothing scaled.
- Checks: none run (no code changed).

### Attempt 2, phase A, continued

- Found it: vtable at 0x72b854 (slots are `jmp` thunks); slot 28 = `GuiControl::onRender` position, thunk 0x401c44 -> `FUN_004e2ea0` = `GuiAngleHud::onRender`. Body: `DAT_009b397c` (server connection) -> `RTDynamicCast` to `GameConnection` (type 0x8f9d48) -> control object at +0x348 -> `RTDynamicCast` ShapeBase (0x8f9be4) -> `Player` (0x8f9e30); on null nothing is drawn; else `dSprintf("%4.1f")` (0x7252d8) of the rotation chosen by `axis` (this+0x98; the third value is the yaw offset by a constant for axis 2), then the text draw. Control object = Camera in flight (`focusOnObject`, `play-gui.md`), so the angle and direction boxes are blank from the shot to the next turn: item 2's blanking rule is cited and matches the port's `botControlled`. No port change needed.
- Not traced: the clock's `00` pad (HYPOTHESIS stays, capture only) and the tray/name (script-cited). Item 2 can be ticked once phase B's suites pass; clock pad remains the one uncited line.
- Checks: none (no code changed; no Proton launch).

### Attempt 2, phase A, clock

- `GuiClockHud` (`playGui.gui:186`): vtable 0x72bb4c, slot 28 thunk 0x40f394 -> `FUN_004e3980` = onRender. Time `FUN_004e3840`: 0 when flag +0x9b is clear, else countdown `max(0, end - now)` (+0x9a = count down, +0xc0 = end). The format `SS` is replaced by `%02d` (0x72bcf8) of `(ms % 60000) / 1000`; so the pad to two digits is cited, and `00` is the stopped or expired clock. Which script call clears +0x9b in flight is a HYPOTHESIS.
- Slot 28 check: `GuiControl` in `vendor/Torque-Marble-Blast-Gold/engine/gui/guiControl.h` has `onRender(Point2I, const RectI&)` after `parentResized`; the full count (SimObject base plus the header's virtuals up to line 264) was not enumerated. Evidence for the pick instead: both classes' slot 28 take the (offset x, y, update rect) arguments and draw text with the profile font, and no other slot does.
- Item 2 rules all cited now except the script flag above. No code changed, no checks.

### Attempt 2, phase A, clock stop

- Console methods registered at 0x70a91f (`setTime`, callback 0x4e3e70), 0x70a97f (`setReverse`, 0x4e3eb0), 0x70a9af (`setRunning`, 0x4e3ee0 -> 0x4e3830: `mov [ecx+0x9b], al`). Nothing clears +0x9b in flight: `setRunning("0")` is only at `client/playGui.cs:29` (`onWake`).
- The `00`: release -> `onStartFire` -> `processStageEnd` -> `cancelClock` -> `SetTurnClock 0` (`server/game.cs:340-352, 376-382`) -> `clientCmdSetTurnClock(0)` (`client/game.cs:6-12`) -> `setTime(1000)`, `setRunning(1)` (`playGui.cs:38-42`); the reverse clock counts that 1 s down and clamps to 0 (`FUN_004e3840`) until `clientCmdStartTurn` (`client/game.cs:1-4`). So `00` comes from the clamp, not a stop. The port's `00` pad (item 2) is cited; port check: the clock should read `01` for up to 1 s after the shot, then `00` (a detail to confirm against `match-hud.ts` in phase B; not changed here).

- **Orchestrator, 2026-11-09: check change to `apps/game/e2e/mvp.ts` step 2 (orchestrator-approved).** Phase B's first MVP run (`work/t-171/mvp1.log`) failed step 2 with clients `[...,1,1]`. The repeat comes right after `gameOver` (tick 7333). A new game rebuilds the turn order from a fresh shuffle, in the original (`script:base/server/game.cs:405-416`, `:339`) and in the port (`setup.rs:197-230` `restart_playing_order`). Neither excludes the last client of the previous game, so the repeat is legal. Step 2 now checks alternation within a game. The other phase B results: `mvp2.log` 7/7, `e2e.log` exit 0, `classic.log` 10/10, `completion.log` 50/50 tasks.

### Attempt 2, phase B (re-analyst, Sonnet)

- Clock: the port printed `00` at once at the release (`clockRemainingMs` is `null` outside the active phase). Fixed in `apps/game/src/match/match-hud.ts` (`clockAfterShot`: 1000 ms at the release, counted down by sim time, clamped at 0, `null` before any turn), citing `client/game.cs:6-12`, `client/playGui.cs:38-42`, `server/game.cs:340-352,376-382`; Bun tests in `match-hud.test.ts` ("the clock after the shot"). Also a JSDoc the lint rule required on the test helper.
- Checks: `bun test src/shell/hud src/match/match-hud` 60 pass; typecheck exit 0; `pnpm lint` in apps/game exit 0. Logs in `work/t-171/`: `mvp1.log` MVP summary 6/7 (orchestrator reports the failing step is the gameOver repeat check it changed; mvp3 7/7), `mvp2.log` 7/7, `e2e.log` run exit 0, `classic.log` exit 0 (orchestrator reads 10/10), `completion.log` exit 0 (turbo 50 tasks).
- Item 1 (1024x768 stretch / HUD scale) moves to T-175; native-size HUD kept. Item 2 cited (GuiAngleHud 0x4e2ea0, GuiClockHud 0x4e3980, setRunning 0x4e3830).

- **Orchestrator review (2026-11-09): PASS.** I reran the suites after the clock fix (`clockAfterShot`): `work/t-171/final-classic.log` 10/10, `final-e2e.log` exit 0, `final-mvp4.log` 7/7. With `mvp3.log` 7/7 that makes two clean MVP runs. Viewed `work/t-171/hud-pair.png`: the boxes and slots are blank in flight and filled in a turn. The HUD scale is T-175.
