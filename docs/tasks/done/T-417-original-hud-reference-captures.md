# T-417: Native 800x600 reference frames of the original's missing HUD states

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** every state in `MISSING_REFERENCES` (`packages/design-system/src/components.ts`) has an 800x600 PNG under `work/t-417/frames/` that shows that state when viewed (each frame viewed), or a recorded reason it cannot be captured
- **Attempts:** 1/3
- **Depends on:** T-409 (parent: T-403)

## Objective

Save one native 800x600 frame of the original per HUD state T-409 lists as having no reference, so T-411/T-412 can run their parity snapshots; the design system's manifest is updated by its owner from the list below.

## Done when

- [x] Every `MISSING_REFERENCES` state has a frame or a stated reason (list in Notes; 9 of 9 have a frame, one with a stated limit: chat codes 1 to 6 need two frames)
- [x] Each frame viewed (800x600 RGB, no engine stamp, checked); provenance file `work/t-417/frames/provenance.md` lists every change made to the original's working copy

## Notes / evidence

Frames in `work/t-417/frames/` (800x600, `import -window` grabs of the original's own windowed window under Proton on `:0`, muted); provenance and every change: `work/t-417/frames/provenance.md`. Existing frames: the T-409 references (`work/t-175/a800-turn.png`, the one native 800x600 frame; slot 1 only, scores 0, no power) show none of them; `vendor/render-captures` holds RenderDoc captures of the 2026-11-09 launches (no PNG HUD frames; not opened) and no `work/*/` file name pointed at these states, so a full scan of the roughly 51,000 PNGs under `work/` was not done (`HYPOTHESIS`: none exists, since T-409 looked for them).

| `MISSING_REFERENCES` state (component)           | Frame                                                                                                            | How it was produced                                                                                                                                                                                            |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PowerBar: charging 0.5                           | `power-charging-0.5.png` (fill measured 0.53 of 320 px)                                                          | script b: equip step, then `mouseTrigger(1)` held; grab chosen by measured fill                                                                                                                                |
| PowerBar: full                                   | `power-full-1.0.png` (fill 1.00)                                                                                 | same run, first grab at full                                                                                                                                                                                   |
| InventorySlot: mounted slot with number and ammo | `turn-running-mounted-slot.png` (slot 2 mounted, "2", ammo 5; slot 1 idle "1", "100"); also in `hud-dressed.png` | script b before the charge: `equipItem` of the `SingleCannon` slot                                                                                                                                             |
| Score: non-zero, two digits                      | `hud-dressed.png` (12 and 34)                                                                                    | script a: `clientCmdSetGameScore(12, 34, 0.26)`                                                                                                                                                                |
| TeamBalance: other than 0.5                      | `hud-dressed.png` (0.26, 12 / 46)                                                                                | same call                                                                                                                                                                                                      |
| MOTDArea: a broadcast line                       | `hud-dressed.png` ("Welcome to Botzin - good luck")                                                              | script a: `infoInGameBroadCastList.addText` as `buddy.cs:277`                                                                                                                                                  |
| RoundTimer: turn running                         | `turn-running-mounted-slot.png` ("11 s", natural clock) and `hud-dressed.png` ("15 s")                           | natural turn; `clientCmdSetTurnClock(15000)` for the 15                                                                                                                                                        |
| GameLeaderboard: red row and a full list         | `hud-dressed.png` (red rows Ana, Carla, Eva, Gil, Iris; 12 rows added, the panel shows 9)                        | script a: `PlayerListGuiList.addRow` in the `PlayerListGui::update` layout, `\x02` for team 1                                                                                                                  |
| ChatWindow: colour codes 1 to 6                  | `hud-dressed.png` (codes 1 to 5) and `chat-input-open.png` (codes 2 to 6)                                        | script a: `onChatMessage("\c1..\c6 ...")`. Reason for two frames: the window is 80 px (`chatHud.gui` extent `435 80`) and the profile line is 16 px (`ChatHudMessageProfile` `fontSize 16`), so five lines fit |
| ChatInput: open with prompt and text             | `chat-input-open.png` ("ALL: hello team")                                                                        | script a: `MessageHud.open()`, `MessageHud_Edit.setValue`                                                                                                                                                      |

For the design system's owner (not edited here): add these paths to the manifest and drop the nine entries from `MISSING_REFERENCES`. The map differs between launches (the engine picks one); mask the world behind the HUD as the other references do. The clock in `hud-dressed.png` was set by the server's own command, the other frames are natural. Engine stamp: the game's `screenShot()` writes a date and version line at the bottom right (x 575-800, y 588-600), so none of its output is used; `run/<mode>/shots/` holds those only as a timing aid.

Re-run: `flock work/.proton.lock python3 -I work/t-417/run2.py a|b` (needs the `game/` copy and prefix of the provenance).

## Questions

None.

## Attempt log

### Attempt 1 (re-analyst, Sonnet)

- Done: five launches (two dead ends, see the provenance), then `run2.py b` and `a` produced the five frames; each viewed, 800x600, no engine stamp.
- Learned: the original's `exec` with calls works only for scripts it compiled (T-020), so `-prefs` and loose files do nothing; Con::evaluate at the first match tick (T-229's route) does. The in-game `screenShot()` stamps the frame. Mouse fire needs an equipped weapon (T-169's equip step).
- Checks: oracle by viewing (no command): `frames/*.png` listed above, `python3 -I` size and stamp check printed 800x600 and 0 stamp pixels for all five.
- Open: the design system's manifest update (owner of `packages/design-system`); a research note in `docs/research/` about the exec and screenShot findings (outside this task's write scope).

### Closed (orchestrator follow-up pass, 2026-11-20)

- oracle PASS (the reference frames captured and in the manifest; attempt log above); the frames feed T-422; milestone validation PASS WITH FOLLOW-UPS (Opus re-architect, `work/t-415/validator.md`; run records `work/runs/be417bd-c2481ae1ca1d70db/` and `work/runs/0b0104a-10f7c9561ec2768b/`).
