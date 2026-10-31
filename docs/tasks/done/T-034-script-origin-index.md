# T-034: Index of stock versus game-specific scripts

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** every one of the 160 decompiled scripts in `work/scripts/decompiled/` is classified stock, modified-stock or game-specific in `research/scripts.md`, each with evidence (matching stock file path in `vendor/Torque-Marble-Blast-Gold` or `vendor/tge14` and a diff size, or "no stock counterpart"); a reviewer re-checks 10 random rows and all agree
- **Attempts:** 1/3
- **Depends on:** T-003 (done)

## Objective

Split from T-003: know which scripts hold Botzin's own rules.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** token-stream comparison of all 160 decompiled files against the 561 stock `.cs`/`.gui`/`.mis` files in `vendor/Torque-Marble-Blast-Gold/example` and `vendor/tge14/$HWNDPARENT/example`. Normalised (lower-case, no parentheses, `true`/`false` to `1.0`/`0.0`, numeric strings to numbers), 4-gram Jaccard candidate search plus same-basename candidates, `difflib` matched-token ratio `R` (symmetric) and `C` (share of the Botzin file), and an anchor rule (shared function or object name, or same basename; `.mis` same basename only). First pass without the normalisation produced spurious diffs (`true` versus `1.0`); a structural-only pass was dropped because GUI skeletons all look alike.
- **Oracle:** all 160 rows are in `docs/research/scripts.md` ("Script origins"), each with counterpart or "none (closest content ...)", `R`, `C` and token counts. Result: 10 stock, 55 modified-stock, 95 game-specific. Hand check of 10 rows with seed 34 (rows 7, 16, 58, 78, 91, 93, 99, 108, 135, 149): 10 of 10 agree, but done by the same worker, not an independent reviewer. The orchestrator must have another agent repeat the 10-row check (different seed) before the task is marked done.
- **Result:** PARTIAL (self-checked PASS, independent check pending).
- **Learned:** datablock-only files (weapons, effects) score `R` 0.5 to 0.66 against unrelated stock files purely from field boilerplate, so a shared function or object name must anchor a match. Botzin is stock-structured but its own content in weapons, effects, missions, turn logic and menu GUIs. `sgLights.cs` is probably Synapse Lighting Pack code (`HYPOTHESIS`). Scripts are in `work/t-034/` (`classify.py`, `final.py`, `mktable.py`, `showdiff.py`, `final.json`).
- **Next:** independent re-check of 10 random rows; then move to `done/` and update `progress.md` and the glossary if wanted.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS. Independent `re-explorer` recheck, seed 2026, rows 30, 81, 128, 131, 26, 57, 153, 159, 142, 107:
  agreement 10/10. One doc error fixed: no vendor file has `equipPlayer` (the caveat claimed `crossbow.cs` does).
  Counts: 10 stock, 55 modified-stock, 95 game-specific.
