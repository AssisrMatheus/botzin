# T-422: HUD parity rows below 95%

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `pnpm exec bun src/snapshots/cli.ts parity` from `apps/storybook` (one run per `HUD_PARITY` entry, real
  GPU, `DYNAMIC-RANGE high=false` in the log) under a run record: each row below reaches 95% against its reference
  crop, or its residual is shown (side-by-side under `work/storybook/parity/<adapter>/`) to be font rasterisation only
  and the owner accepts it in this file's Questions. The story baselines stay byte-identical to the parity renders, or
  are re-blessed with the owner's approval.
- **Attempts:** 0/3
- **Depends on:** T-403 (done)

## Objective

Bring the match HUD rows that T-415 left below the 95% look rule to 95%, or get the owner's acceptance of each
residual that is glyph rasterisation only.

## Done when

- [ ] Score: match-start / `score-frame` 93.24, totals / `score-dressed` 88.71
- [ ] RoundTimer: idle 89.75, fifteen 91.32
- [ ] MOTDArea: broadcast / `motd-dressed` 94.18
- [ ] Inventory: match-start 94.88, mounted 94.72
- [ ] InventorySlot: mounted / `inventory-slot-mounted-hud` 92.25; idle / `inventory-slot-frame` 83.50
- [ ] Each row at 95%, or an owner-accepted rasterisation residual recorded here with its side-by-side

## Notes / evidence

- Scores and residuals: T-415 ([`../done/T-415-ui-closing.md`](../done/T-415-ui-closing.md), "Parity" table, `work/t-415/final-parity.log`), side
  by sides `work/storybook/parity/nvidia-ampere/<story>.side.png`, sheets `work/t-415/sheets/parity/`. Scene-level
  comparison against the original's frames and the pre-refactor port: `work/t-415-compare/report.md`,
  `work/t-415-compare/fix/final/scores.txt`. Original frames: `work/t-417/frames/`, `work/t-175/a800-turn.png`.
- Residuals seen by T-415 and its validator: Score label and digit glyph edges (Ozone, FFF Galaxy); RoundTimer digit
  dots, the lighter and smaller `s`, display rim corners; MOTD Tahoma spacing; Inventory counter digits and boxes
  (slot pictures masked); InventorySlot mounted glyph edges of `2` and `5`, box corners.
- **InventorySlot idle is a reference-crop offset first** (T-415 attempt 3): the component matches the bitmaps and
  slot 2; the original draws slot 1 at x 456, slot 2 at 489 and slot 3 at 523 (tab from 469, 502, 536), while the
  `inventory-slot-frame` crop in `packages/design-system/src/components.ts` takes slot 1 at 455, and its test requires
  a whole 34 pitch. Against a scratch crop at 456 (`work/t-415/ref-slot1-at-456.png`) the score is 88.47, the tab
  exact, the number and ammo digits one unit right of slot 1's. `HYPOTHESIS`: `InvDlg`'s relative sizing
  (`playGui.gui:299`) rounds the later positions down (`updateInv`, `playGui.cs:56-73`). Moving the crop changes the
  manifest's pitch rule; decide whether the crop takes the slot as drawn (456) or the slot as authored (455).
- Font sizes: T-415 fitted each face to the Torque cell height (`--game-primitive-font-size-<face>-<size>`, `be417bd`);
  remaining differences are hinting and rasterisation (vector faces against the original's `.gft` bitmaps,
  `docs/research/gft-fonts.md`).
- **Blessing is not a parity pass.** All 75 story baselines are blessed as regression references: 65 by the T-415
  agent under the owner's 2026-11-20 instruction ("try to bless it as much as you can autonomously"), and the
  inventory-slot stories (idle and empty, which had failed, with mounted) by the orchestrator on 2026-11-20 after
  viewing them. A blessed baseline says the story has not changed, not that it matches the original.
- Captures run with the sRGB colour flags of `apps/game/e2e/browser.ts` (T-415): `--force-color-profile=srgb` and
  `--disable-features=WaylandWpColorManagerV1,WaylandColorManagement,HDR`; a log without `DYNAMIC-RANGE ... high=false`
  is not a reading.

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).
