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
- **Attempts:** 1/3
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

Orchestrator clarification of oracle item (3), 2026-11-07 (after the independent check; not a loosening): the shadow
count uses T-109's review rule, at 800x600 with the original BOX-downscaled from 1024x768 and a pixel counted as
shadow when its max channel is at most 70; the original gives 38, so PASS needs 31-45. The ink box stays within 1 px
at 1024x768. The capture must show the bot under the original's name, `Player (1)`, not `Player.1 (1)`.

Owner rule, 2026-11-07 (visual parity at 95%, `architecture/validation.md`): item (3) also passes when, with the
correct text `Player (1)`, at least 95% of the pixels in the nameplate text region at 1024x768 are within the per-pixel
tolerance the independent check used (10% per channel). The ink box and shadow measures above remain valid ways to
pass; the text itself must be exact.

## Questions

## Attempt log

### Attempt 1 (re-analyst, Sonnet)

- **Did:** (1) `docs/research/gft-fonts.md`: layout is stock `GFont::read` v1 (`gFont.cc:388-439`), every field decoded, hex
  dump cited. (2) `tooling/gft-convert` (Rust, indexed): strict reader, accepts all 62 `.gft` of `client/ui/cache`;
  `measure ... "Player (1)"` prints `advance 47 px` and `P` 5x8; tests native and wasm. Output in
  `work/converted/client/ui/cache/Arial_14.{png,json}`. (3) `gui-font.ts` (+ test) and `nameplate.ts` blit glyphs from the
  sheet (`dglDrawText` rule, `dgl.cc:333-349`); `GUI_FONT`, `emPx` and the advance table are removed from
  `nameplate-rules.ts`; engine owns the font (`match-engine.ts`, disposed in `dispose` and on a failed boot);
  dev route `/__dev/gui-font/Arial_14.*` added to `apps/game/astro.config.mjs` (outside the listed write paths, 3 small
  hunks, needed to serve the files). `guiCanvas.cc` citation fixed (1101 tge14, 1011 MBG) in `nameplate-rules.ts` and
  `nameplate-hud.md`.
- **Gate:** `pnpm format`, `typecheck`, `test` pass; lint passed on the last run.
  `test:e2e` NOT run by me (the host's e2e lock was busy for a long time).
- **Not done:** the pose-1 comparison (ink box within 1 px, shadow count within 20%) is for the orchestrator's independent
  agent. Capture: `PATH="$PWD/apps/game/node_modules/.bin:$PATH" flock work/.e2e.lock bun run work/t-109/capture-800.ts work/t-115/port work/t-028/original.json`
  from the repo root, output `work/t-115/port.png` plus `port-region.json` (I ran it once, under the lock, to confirm it renders; no comparison made; log `work/t-115/capture.log`; needs `apps/game/node_modules/.bin` on PATH for `agent-browser`); compare with `work/t-109/v2/compare.py`.
  Grey-to-alpha for the sheet is `HYPOTHESIS` until that comparison. The renderer.info memory-return-to-baseline e2e check
  is not added (`apps/game/e2e` was outside my write paths): plates already dispose their texture per plate and the font
  disposes its canvases; an e2e check is still owed.
- **Next:** independent comparison, `test:e2e`, memory-baseline check; then move to `done/`.

## Independent comparison (item 3)

2026-11-07, re-architect. I wrote none of the change. **Item (3): FAIL as captured; the cause is the label text, not the
font.** Scratch: `work/t-115/review/` (scripts `measure.py`, `cols.py`, `splice.py`, `edges.py`, run with `python3 -I`;
outputs `measure.txt`, `measure-spliced.txt`, `cols.txt`, `edges.txt`, `side.png`). Masks and boxes are T-109 review2's
(`work/t-109/review2/t.py`): ink `B>=150, R>=170, |R-B|<=70`; shadow `max channel <= 70`; box `(355,228)-(445,249)` at
800x600 and `(455,292)-(570,318)` at 1024x768.

- **Capture.** I re-ran the Attempt-log command under `flock work/.e2e.lock` into `work/t-115/review/p800.png`; it is
  byte-identical to `work/t-115/port.png` (MD5 `ac16dc0e…`), so the render is deterministic.
- **The port draws `Player.1 (1)`; `stop-6.png` shows `Player (1)`** (`side.png`; glyph runs in `cols.txt`). The capture
  scenario has two clients named `Player`, so `unique_player_name` (`packages/sim/src/setup.rs:39`, from
  `clientConnection.cs:215-223`) suffixes the plated bot. The `.1` adds 9 px of advance.
- **As captured, 1024x768 (port stretched BILINEAR, `stop-6.png` as is): ink box FAIL.** Original ink x 481..539, rows
  304..316; port x 475..544, rows 304..317 (6 px off). Shadow 60 against 58 (1.03).
- **As captured, T-109's rule (800x600, original BOX-downscaled): shadow FAIL.** Original 38 (ink x 376..421, rows
  238..247); port 61 (ink x 371..425), +61%.
- **Font only (`splice.py`: the port's own glyphs with the `.1` columns removed, re-centred -5/+4 px, which the glyph runs
  show is how centring splits the 9 px).** This is my reconstruction, not a render.
  - Ink box: 1024 BILINEAR x 481..539, rows 304..316, 0 px off; BICUBIC 0 px; NEAREST 1 px. 800: x 376..421, rows
    238..247, identical. Every glyph of `Player (1)` sits on the same columns as the original's.
  - Shadow: 800 rule 53 against 38 (+39%, FAIL). 1024: BILINEAR 46 against 58 (0.79, just outside), BICUBIC 63 (1.09),
    NEAREST 90 (1.55). The count depends on the resampler more than on the font, so ±20% is not a stable test in either
    domain. The 800 maps (`measure-spliced.txt`) show why: the port has a shadow pixel right of every vertical stroke
    (`l`, `P`, `e`), which BOX-downscaling the 1.28x-stretched original blurs above the 70 threshold.
- **Grey as alpha: `HYPOTHESIS`, not settled.** The sheet has 63 intermediate grey levels (3,895 of 12,870 non-zero
  pixels). At 1024 the spliced port's text box (x 476..545, rows 300..318) has mean |diff| 3.8% against the original
  (11% of pixels differ by more than 10%); T-109's fitted browser font had 8.6% and 30%. That is consistent with grey as
  alpha but does not tell it from a thresholded mask: the luminance histograms differ mostly in the yellow background
  bins, and the original's own edges are resampled.
- **To fix (author):** capture the bot with the same name as the original (one `Player`, or plate the client the
  original plates), then re-run this comparison. Shadow: say in the Oracle line which domain and resampler count, since
  38 is the 800/BOX number and the 1024 original has 58; that is an oracle edit for the orchestrator, not the worker.
- Side effect: running `work/t-109/v2/compare.py` wrote its crops into `work/t-109/v2/`; I regenerated them from
  `work/t-109/v2/p800.png`.
- **`test:e2e`:** `flock work/.e2e.lock pnpm --filter @botzin/game test:e2e`, exit 0, first result line `PASS game e2e`
  (log `work/t-115/review/e2e.log`). That covers item (4)'s e2e half only, not item (3).
