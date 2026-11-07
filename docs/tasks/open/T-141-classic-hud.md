# T-141: Classic HUD, roughly like the original

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `docs/research/play-gui.md` maps `work/scripts/decompiled/base/client/playGui.cs`, the playGui `.gui` controls and the image files they name (paths under `vendor/Botzin!!!`, copied to `work/` per INV-ORIGINALS-001/002) to the MVP HUD elements: health, charge, angle or pitch, wind, turn clock, whose turn, score, ammo or weapon; (2) the React HUD (`apps/game/src/shell/`) shows each element from the store, using the original images served by the dev server only (like the `.gft` route), laid out in a centred 4:3 box per ADR 0018 Decision 4 (owner: one GUI pixel is one CSS pixel; 3D view fills the margins); (3) a dev capture at 1024x768 beside an original capture is saved under `work/t-141/`, and each element sits within 10 px of the original's position (script-measured; 'roughly similar' is the owner's bar, ADR 0018's 1 px frame stays for later); (4) `test:e2e:mvp` step 5's HUD-score check finds the score element (verify with a short dev run of the HUD seam, not a played match); (5) `test:e2e`, `test:classic` and the completion line pass.
- **Attempts:** 0/3
- **Depends on:** T-117, T-121

## Objective

The in-match HUD looks roughly like the original's, built from its own images. Replaces T-129 (strict 4:3 frame, later) and T-122 (score).

## Done when

- [ ] Every oracle item passes

## Notes / evidence

MVP push (owner, 2026-11-07): one map, one bot, one weapon, Classic preset, plays and sounds like the original,
roughly similar UI, no lobby. Validate from the code (AGENTS.md); a played browser match only as the final milestone.

## Questions

## Attempt log
