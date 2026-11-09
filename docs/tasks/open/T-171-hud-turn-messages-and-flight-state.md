# T-171: Turn messages at the original's size and place, and the HUD's state during flight

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. **Turn messages:** at 1024x768 the original's "Get Ready / Player!" and "Row N of M" are 1.29 times the port's size (354x39 against 274x30; 435x49 against 337x40), the first line 44 px higher (y 184 against 228), and the port's centre 5 to 6 px right (`docs/mail/T-169.md` item 3, frames `work/t-169/frames/sheet-turn.png`). The rule for the size (whether the GUI or font scales with the resolution), the vertical place and the centring (how spaces count) is read from the original's code and GUI files and cited; the port follows it, not a fitted factor. At 1024x768 and 800x600 the port's text boxes are within 2 px of the original's in size and position, and T-168's 7 px horizontal offset is explained or gone.
  2. **HUD in flight:** from the shot until the next turn the port blanks the angle and direction boxes and empties the weapon slots, and prints the weapon name at `nextTurn`, as the original (`docs/mail/T-169.md` item 4, `work/t-169/frames/hud-bottom.png`); the clock pads to two digits (`00 s`). Each rule is cited from the scripts or binary.
  3. Bun tests cover items 1 and 2; port frames beside the original's saved as PNG under `work/t-171/` and viewed, the 95% look comparison passing on the text and HUD regions (reuse `work/t-169/` and `work/t-168/` frames of the original; capture again only if none shows the state); `test:e2e`, `test:classic` 10/10, `test:e2e:mvp` 7/7 and the completion line pass.
- **Attempts:** 1/3
- **Depends on:** T-168, T-169

## Objective

Follow-up of T-169's live capture (`docs/mail/T-169.md` items 3 and 4): the turn messages and the HUD during flight look and behave as the original's. The "Welcome Player" chat box is out of scope (chat is not MVP, owner 2026-11-08).

## Done when

- [ ] Oracle item 1
- [ ] Oracle item 2
- [ ] Oracle item 3

## Notes / evidence

- Research: `docs/research/play-gui.md`, "Turn messages: size, place, centring; the HUD in flight (T-171)".
- Item 1 finding: the 1.29 factor is the capture (the original runs at 800x600, `prefs.cs:110`, stretched 1.28 by Proton/Xvfb); at its own 800x600 size and place the port already matched (277x39 against 276x40, vertical 0-1 px). The 7 px offset is `getStrNWidthPrecise` (last glyph overhang) in `GuiMLTextCtrl` centring; fixed in `center-print.ts` (`preciseWidth`, `lineOrigin`).
- Item 2: `botControlled(phase)` blanks the angle and direction boxes, the tray and `MountedName` from `releasing` to the next `starting`; `MountedName` re-arms at the next turn; clock pads to `00`; the degree sign was drawn twice (the bitmap has it), removed from the text.

## Questions

- 2026-11-08: The original runs at 800x600 and its window stretches the whole frame (3D and GUI) to the window size. The port draws the HUD at native size, so at 1024x768 its turn messages and dialogs are smaller than the original's stretched ones. Scale the HUD like the original (box/800), accepting that dialogs then cover more of the scene, or keep native-size HUD? (owner)

## Attempt log

### Attempt 1 (re-analyst, Sonnet)

- Done: item 1 rule found. The 1.29 factor is the capture: the original lays out at 800x600 and a 1024x768 window shows it stretched 1.28 (`prefs.cs:110`; a native `1024 768` pref copy, `work/t-171/orig1024-turn.png`, shows the same boxes). At 800x600 the port matched already (0-1 px). The 7 px offset is `GFont::getStrNWidthPrecise` (last glyph overhang) in the ML centring; ported (`preciseWidth`, `lineOrigin`), port x 260-535 against the original's 260-536 (`work/t-171/boxes.txt`, `pair-800-turn.png`). Item 2 ported: angle boxes, tray and weapon name blank from `releasing` to the next `starting`, name re-armed at the next turn, clock `00`, doubled degree sign removed; flight frames match (`hud-pair.png`, 98.3% / 96.7%).
- Tried and reverted: scaling the dialogs by box/800 matched the original's 1024 frame (3-4 px mask edge) but covered the bot in the T-130 fire frames and broke Classic row 4; kept ADR 0018 unscaled fonts. Open for the owner: scale the whole HUD as the original's window does.
- Checks: bun tests `src/shell src/match` 183 pass; lint, format, typecheck exit 0 (`work/t-171/completion.log`); `pnpm test` exit 0 (`test.log`); `test:e2e` 0 and `test:e2e:mvp` 0 (run before the scaling revert, `test:e2e*.log`); `test:classic` 8/10 after the revert (`test:classic.log`): row 1 (readback of the shot) and row 3 (bot pose numbers) fail. Not shown to be mine: row 1 also failed before my scaling and both touch the 3D frame, where T-170's uncommitted `match-engine.ts` and `camera-params.ts` change the camera; not isolated (no stash allowed). e2e and mvp were not rerun after the revert.
- Open: oracle item 1 at a 1024 window (needs the owner's HUD-scale decision); item 3 classic 10/10 and a final e2e rerun once T-170 lands.

- **Orchestrator review (2026-11-08): FAIL on item 3, not committed.** Item 1's finding accepted as a lead: the 1.29 factor is the capture's 800x600 to 1024x768 stretch (`prefs.cs:110`), the 7 px offset was the last glyph's overhang (fixed). Item 2 implemented; the angle-box blanking rule is read from the capture only (HYPOTHESIS until cited from the scripts or binary). Open: (a) cite item 2's rules; (b) `test:e2e` and `test:e2e:mvp` re-run after the scaling revert; (c) `test:classic` 8/10 (rows 1 and 3) on the mixed tree: isolate from T-170 (row 1 is T-170's intended camera change); (d) owner question below. The code is in the working tree, uncommitted.
