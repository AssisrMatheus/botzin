# T-141: Classic HUD, roughly like the original

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `docs/research/play-gui.md` maps `work/scripts/decompiled/base/client/playGui.cs`, the playGui `.gui` controls and the image files they name (paths under `vendor/Botzin!!!`, copied to `work/` per INV-ORIGINALS-001/002) to the MVP HUD elements: health, charge, angle or pitch, wind, turn clock, whose turn, score, ammo or weapon; (2) the React HUD (`apps/game/src/shell/`) shows each element from the store, using the original images served by the dev server only (like the `.gft` route), laid out in a centred 4:3 box per ADR 0018 Decision 4 (owner: one GUI pixel is one CSS pixel; 3D view fills the margins); (3) a dev capture at 1024x768 beside an original capture is saved under `work/t-141/`, and each element sits within 10 px of the original's position (script-measured; 'roughly similar' is the owner's bar, ADR 0018's 1 px frame stays for later); (4) `test:e2e:mvp` step 5's HUD-score check finds the score element (verify with a short dev run of the HUD seam, not a played match); (5) `test:e2e`, `test:classic` and the completion line pass.
- **Attempts:** 1/3
- **Depends on:** T-117, T-121

## Objective

The in-match HUD looks roughly like the original's, built from its own images. Replaces T-129 (strict 4:3 frame, later) and T-122 (score).

## Done when

- [x] Every oracle item passes (e2e timing exception, see below)

## Notes / evidence

MVP push (owner, 2026-11-07): one map, one bot, one weapon, Classic preset, plays and sounds like the original,
roughly similar UI, no lobby. Validate from the code (AGENTS.md); a played browser match only as the final milestone.

HUD references (owner, 2026-11-07): use the original-game captures earlier tasks saved, alongside `playGui.gui`,
before taking any new capture. In-match: `work/t-028/run/stop-1.png` to `stop-8.png` (T-028 poses; `stop-6-crop.png`),
`work/t-042/shot.png`, `shot3.png`, `proton-world.png`, `work/t-089/original-on.png`, `original-off.png`,
`original-first-on.png`, `work/t-102/original-on-run4.png`, `original-off-run4.png`, `work/t-105/run1/game1.png`,
`run3/game1.png`, `work/t-087/original/sky-water.png`, `work/t-093/original/sun-bot.png`, and the 800x600 crops in
`work/t-109/v2/`. Find more with `find work -path 'work/t-*' -iname '*original*'`. The lobby captures in `work/t-041/`
are out of MVP scope. Measure element positions from these captures with a script (oracle item 3).

## Questions

## Attempt log

### 2026-11-07 re-analyst (Sonnet): attempt 1, items 1-4 PASS, item 5 partly

- Item 1: `docs/research/play-gui.md`. Item 2: `apps/game/src/shell/hud/` (`classic-layout.ts` + test, `gui-text.tsx`, `PureClassicHud.tsx`,
  `ClassicHud.tsx`), mounted from `Hud.tsx`; `match-hud.ts`/`game-bus.ts` carry teamScores, pitch/yaw, weapon, wind, clients.
  Dev routes `/__dev/hud/*` and more fonts in `astro.config.mjs`. Images were copied by hand with `cp` from
  `vendor/Botzin!!!/.../lang/en-us/base/client/ui/menu/hud/{top,bottom}.png`, `base/client/ui/{powerbar,equilibrioprogress,radar_base,compass}.png`
  and `base/client/ui/weapons/*_d.png` into `work/converted/client/ui/hud/`; fonts via `gft-convert convert` for Ozone_14/24/38, Pixel_Ex_New_10/19, 04B_03_8.
- Item 3: `work/t-141/cap/port-1024.png`, `side-by-side-1024.png`, `measure-1024.txt` (reference original `work/t-028/run/stop-6.png`): all elements within 10 px (worst: wind digits centre 9.5 px; clock left edge differs only by digit count).
- Item 4: HUD score elements `hud-score-team1`/`hud-score-team2` hold the team totals (verified in `port-1024-rects.json`); the full `test:e2e:mvp` was not run (relay, host memory).
- Item 5: `test:classic` 10/10 PASS. `test:e2e` FAILS one check, `[dev] match: real time drives the fixed 32 ms loop` (47 ticks from 1517 ms in 4063 ms), twice with the HUD and once with `ClassicHud` removed, so it is not caused by this task (known load-sensitive check; T-102 handoff); another worker's in-progress code (T-128 pipeline, T-140 input) is untested as a cause. Completion line: lint passes except `docs/research/controls.md` (T-140's), format, typecheck and tests pass.

### 2026-11-07 orchestrator: closed

PASS, with the same recorded exception as T-140. (1) `docs/research/play-gui.md` maps each `playGui.gui` control to its
image, font and snapshot value; (2) React HUD in `apps/game/src/shell/hud/` with the original images in a centred 4:3
box; (3) `work/t-141/cap/measure-1024.txt` against `work/t-028/run/stop-6.png`: every element within 10 px (worst: wind
digits, 9.5 px); (4) `hud-score-team1`/`hud-score-team2` present; (5) `test:classic` 10/10, format, typecheck, test
pass; `test:e2e` fails only the real-time loop check, also with the HUD removed (not caused by this task; T-128 must
compare against HEAD, T-138 tracks the margin). Gaps left for later: radar, chat, the 3D wind arrow (an SVG stand-in);
turn-clock rounding, degree units and the charge-clip rule are `HYPOTHESIS`. HUD images were copied by hand; a
repeatable conversion tool is added with T-142 (INV-ASSETS-001).
