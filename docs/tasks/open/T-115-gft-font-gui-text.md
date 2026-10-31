# T-115: GUI text from the original's `.gft` bitmap fonts

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the `.gft` layout used by `Arial_14.gft` is documented from the binary or the stock
  Torque reader it matches (`bin:` citations; checked as stock per AGENTS.md), with every header field decoded;
  (2) a repeatable converter under `tooling/` (Rust, INV-STRUCTURE-006) or a loader turns it into a glyph atlas plus
  metrics, listed in `tooling/index.md`, and its output for `Player (1)` gives the 47 px advance and the 8-row `P`
  T-109 measured; (3) the nameplate text is drawn from that atlas, `GUI_FONT.emPx = 11` (a fit) is gone, and at
  T-028's pose-1 camera, stretched to 1024×768, the text ink box is within 1 px and the shadow pixel count within
  ±20% of `work/t-028/run/stop-6.png` (T-109 review counted 38 shadow pixels in the original), recorded by an agent
  that did not write the change; (4) `pnpm lint && pnpm format && pnpm typecheck && pnpm test` and
  `pnpm --filter @botzin/game test:e2e` pass.
- **Attempts:** 0/3
- **Depends on:** T-109, T-114 (both edit the nameplate files; start after T-114 lands)

## Objective

Nameplate text uses the original's Arial 14 bitmap font instead of a fitted browser font size.

## Done when

- [ ] `.gft` layout documented with citations
- [ ] Converter or loader under `tooling/` or the app, indexed, with a test
- [ ] Nameplate text from the atlas; fitted `emPx` removed; pose-1 comparison recorded independently
- [ ] Gate and `test:e2e` pass

## Notes / evidence

- T-109 review (`done/T-109-nameplate-health-bar.md`, "Independent check of attempt 2"): glyph shapes and shadow differ
  (10 shadow pixels against 38); only a `.gft` loader fixes it. Font from `defaultProfiles.cs:1,17-18`, inherited by
  the nameplate profile (`customProfiles.cs:476`).
- Also fix the stock citation in `apps/game/src/renderer/nameplate*.ts`: `guiCanvas.cc` canvas bounds are at line
  1101 in tge14 and 1011 in Marble Blast Gold, not 1103-1107.
- Converted fonts are original-derived: local only, never committed (INV-ORIGINALS-002).

## Questions

## Attempt log
