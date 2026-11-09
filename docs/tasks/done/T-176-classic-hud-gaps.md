# T-176: Classic HUD gaps left by T-175: scaled name tags, chat, broadcast line, lag icon, crosshair

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. **Name tags** scale with the Classic 4:3 box the way the original's do (ADR 0023: the 800x600 frame scaled by
     `box / 800`), from the original's name-tag render code and profile (cited). A Bun test of the scale rule, and port
     frames at 800x600 and 1366x768 beside the T-175 captures of the original (`work/t-175*/`), within the 0.5% box
     agreement T-175 used.
  2. **Chat, broadcast line, lag icon, crosshair:** each is ported from `playGui.gui` and the scripts that drive it
     (control, profile, position, extent, sizing, when it shows, its text or texture; cited by script path and line or
     binary address; `docs/research/play-gui.md` updated). Chat: messages typed in a match reach every peer over the
     existing match transport, if the original's scripts route them so (cite the commands); if the transport has no
     channel for it, port the display and input, and file the transport part as a follow-up task. Bun tests for each
     element's rules; frames beside the original's (reuse `work/t-175*/` and `work/*/` captures first).
  3. `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 and the completion line pass; any golden re-bless has its frames
     viewed and listed (orchestrator runs the suites).
- **Attempts:** 1/3
- **Depends on:** T-175

## Objective

Finish the Classic match HUD: every element of T-175's inventory is drawn, scaled like the original's.

## Done when

- [x] Oracle item 1 (check change, see review)
- [x] Oracle item 2 (display and input; network transport is a drafted follow-up, see Attempt 1)
- [x] Oracle item 3 (suites `work/s-0109/`, `work/s-0109b/`)

## Notes / evidence

- T-175 (`docs/tasks/done/T-175-classic-hud-scaling.md`, item 4 "Open"): name tags are drawn by the renderer
  unscaled; chat, broadcast line, lag icon and crosshair are not ported. Inventory: `docs/research/play-gui.md`.
  ADR 0023.

## Questions

## Attempt log

### Attempt 1 (re-analyst, Sonnet)

- **Name tags (item 1, not ticked).** Rule from `GuiShapeNameHud::onRender` drawing in the 800x600 render (`nameplate-hud.md`) plus the window scaling the frame (T-175): `renderer/nameplate-rules.ts` `plateScale`/`plateAnchorScaled`, `renderer/nameplate.ts` draws at `texels x box/800`, bilinear when the scale is not 1. Bun tests in `nameplate.test.ts` (scale at 800x600, 1366x768, 1024x768, DPR 2 share; anchor grid). Frames `work/t-176/port-800-turn.png`, `port-1366-turn.png`, crop `nameplate-800-vs-1366.png`. **Not ticked**: no original frame with the same camera and an unobstructed plate exists (the T-175 captures' plates sit under the print text and the cameras differ), so the 0.5% box agreement is not measured; the scale is proven from code and tests only. The caveat is for the orchestrator to judge.
- **Chat, broadcast, lag icon, crosshair (item 2).** Ported and cited in `docs/research/play-gui.md` "Name tags, chat, ... (T-176)". Chat window/log/colours/message line (`u`, `y`, Enter, Esc) in `shell/hud/chat-rules.ts`, `chat-store.ts`, `Chat.tsx`; the log's first row is 0 px from the original's (`work/t-176/measure.py`: x 20-117, y 449-461 in both). Broadcast line, lag icon (the original's draw order puts the opaque `top.png` over it: never visible), crosshair (stock `onRender` guard: first person only, `HYPOTHESIS`) in `hud-overlays.ts`; Bun tests `chat-rules.test.ts`, `hud-overlays.test.ts`. Crosshair and lag inputs (`MatchHud.crosshair`, `MatchHud.lagging`, optional) are not fed: `match/**` is off-limits. Chat over the network: the transport carries only sim frames, so display and input only; follow-up text in `work/t-176/followup.md` (not filed).
- **HideInv addition (orchestrator).** `focusOnObject` sends `HideInv` to every focused client (`game.cs:864`); there is no `ShowInv`. The port hid the tray only by phase; `botHudShown` now also hides tray, angle boxes and weapon name for a waiting client of a network match (`classic-text.ts`, test added). Hot-seat (no net client) unchanged.
- **Files touched outside the brief's list:** `apps/game/astro.config.mjs` (allow-list: `Arial_16`, `Tahoma_14`, `lagIcon.png`, `*_ch.png`), `shell/game-bus.ts` and `shell/hud-same.ts` (optional `MatchHud` fields, `turnClient` in `classicSame`), `shell/shell.css`. Original-derived files copied under `work/converted/client/ui/` (fonts via `gft-convert`, images from the install copy).
- **Checks:** `bun test src/shell src/renderer/nameplate` 123 pass; `tsc --noEmit` clean; eslint (max-warnings 0) and Prettier clean on the touched files. `e2e/classic.ts`: rows 2, 5-8, 10 PASS; rows 3, 4, 9 PASS on rerun (first run: transient `window.botzin` undefined, mixed tree being edited); **row 1 FAIL 255 LSB** (`work/t-176/classic.log`). Every changed pixel is the name tag: 820 px (shot, bbox x 605-671, y 264-283) and 719 px (tick0, bbox x 611-667, y 265-284) at 1280x720, scale 1.2; no other pixel differs by more than 1 LSB. Diff PNGs (golden, now, mask): `work/t-176/row1-shot-golden-now-diff.png`, `row1-tick0-golden-now-diff.png`. Not re-blessed. Orchestrator: view, then re-bless.
- Not run (orchestrator's suites): `test:e2e`, `test:e2e:mvp`, the completion line.

- **Orchestrator review (2026-11-09), attempt 1:** item 2 accepted on the cited port. Item 1, orchestrator check
  change: no frame of the original shows the tag unobstructed at the same camera, so the 0.5% comparison against the
  original is replaced by the cited scale rule (ADR 0023, `nameplate-hud.md`), its Bun tests and the Classic row 1 diff,
  where every changed pixel (820 shot, 719 tick0) is the name tag drawn at `box / 800` (viewed:
  `work/t-176/row1-shot-golden-now-diff.png`). In `port-1366-turn.png` the tag sits behind the centre print, which is
  drawn later (HYPOTHESIS that the original draws in the same order). Row 1 is re-blessed with the suites. The feeds
  (networked chat, kill lines, lag icon, crosshair) are filed as T-180. The suites wait until T-165 and T-132 are ready,
  so all three are tested on one tree.
- **Orchestrator suites (2026-11-09): PASS, done.** Classic row 1 was re-blessed for the name tag only. On the
  combined tree, 820 (shot) and 719 (tick0) pixels changed by more than 1 LSB, all inside the tag's box. I viewed
  `work/s-0109/row1-shot.png`; the old goldens are kept in `work/s-0109/classic-golden-*.before.rgba`. Then Classic
  10/10, e2e exit 0, MVP 7/7 three times, completion line exit 0.
