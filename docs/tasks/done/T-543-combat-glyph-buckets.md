# T-543: World-space combat glyph buckets

- **Goal:** G1
- **Agent:** Main loop
- **Oracle:** Run glyph-buckets.test.ts and compare atlas-colored fixture pixels on the RTX 3070.
- **Attempts:** 1/3

## Objective

Draw damage, healing and pickups using the original bitmap glyphs with one rectangle per line and an optional shadow. [Contract](../../specs/game/scenes/match.md).

## Attempt log

### 2026-12-02

The overlapping-glyph and slot-reuse regression passed. Red and green glyphs each covered exactly 64 pixels.

Independent Codex validation passed. [Integration evidence](../../handoff/2026-12-02-skate-techniques.md).
