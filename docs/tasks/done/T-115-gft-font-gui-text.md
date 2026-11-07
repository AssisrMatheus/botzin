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
- **Attempts:** 3/3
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

Orchestrator, 2026-11-07: when T-115 lands, re-bless `test:classic` row 1's readback golden
(`work/t-091/classic-golden-*`) from the committed tree; T-130 blessed it with T-115's edits in progress.

## Questions

- The capture of `Player (1)` selects the red-team bot, but the reference text is white. Please supply a dev-only
  capture hook to display the white-team bot under `Player (1)` without changing simulation naming; requested in
  `docs/mail/orchestrator.md`.

## Attempt log

### Attempt 3 (2026-11-07, re-analyst, Codex)

- Added `match.plateName(id, text)` in development builds only. It overrides the renderer's label, not the snapshot or simulation; `null` clears the override. The existing T-117 seams remain intact.
- Baseline capture, before the shadow fix: `PATH="$PWD/apps/game/node_modules/.bin:$PATH" flock work/.e2e.lock bun run work/t-115/capture-white.ts work/t-115/attempt3-baseline work/t-028/original.json` produced `work/t-115/attempt3-baseline.png`. Entity 1's snapshot still says `Player.1 (1)`; the capture hook displays `Player (1)` instead. Log: `work/t-115/attempt3-capture.log`.
- The font now owns one nearest-filtered atlas. Glyph quads are batched until an overlap requires a new ordered batch; black and colour passes each copy the current linear framebuffer, encode to sRGB, blend coverage, and decode back to the scene target. The r186 `ViewportTextureNode`, `NodeFrame`, `WebGPUBackend`, and `ColorSpaceFunctions` sources describe the object update, framebuffer copy and transfer functions; see `docs/research/gft-fonts.md`. This applies before optional post-processing and non-default tone mapping and costs two full-frame copies per batch.
- A controlled test compared the rendered `Player (1)` against the same scene with labels hidden, without comparing the original: `work/t-115/blend-formula-check.py` found mean absolute channel error 0.08/255 against display-space blending, versus 13.57/255 against a linear-blend prediction, over 215 glyph pixels. The first run exposed fog on the glyph meshes; placing them at the camera like the bar fixed it.
- Post-fix capture for the independent checker: `PATH="$PWD/apps/game/node_modules/.bin:$PATH" flock work/.e2e.lock bun run work/t-115/capture-white.ts work/t-115/attempt3-final work/t-028/original.json`; image `work/t-115/attempt3-final.png`, log `work/t-115/attempt3-final.log`. Entity 1 is the white-team bot and the dev override displays `Player (1)` without changing its snapshot name.
- The browser reported no errors and resource counts returned to the same baseline after two resets: 31 geometries, 37 textures, 2 entities and 16 scene children each time (`work/t-115/resources-final.log`).
- The production build passed and a search of `apps/game/dist` found no `plateName` command. The locked `test:e2e` run failed its real-time loop timing check (47 ticks from 1517 ms fed in 4135 ms elapsed), the same check that failed before the rendering change (4072 ms); logs `work/t-115/attempt3-e2e-final.log` and `work/t-115/attempt3-e2e.log`. A further locked retry failed that check at 1767 ms fed in 4052 ms elapsed (`work/t-115/attempt3-e2e-retry.log`).
- The completion line retry passed lint, format and typecheck, then failed the out-of-scope simulation's `golden_match_tick_allocations` test (231 allocations, expected 0); log `work/t-115/final-test.log`. Another run after concurrent simulation edits stopped at Clippy's `used_underscore_binding` in `packages/sim/src/projectile.rs:135`. The game unit tests separately passed (278 tests), and the modified renderer files passed lint.

### Attempt 2 (2026-11-07, re-analyst, Codex)

- **Capture:** `PATH="$PWD/apps/game/node_modules/.bin:$PATH" flock work/.e2e.lock bun run work/t-115/capture-player.ts work/t-115/player work/t-028/original.json` produces `work/t-115/player.png`. The script selects snapshot name `Player (1)`; `player-found.json` records entity 2 and that name. This bot is red-team, so the screenshot has red text, while the original has white text: it is not a valid item (3) comparison. A dev-only white-team name hook is requested in `docs/mail/orchestrator.md`.
- **Code trace:** REA/Ghidra `bin:0x4e5660` draws black then colour one pixel up and left through `bin:0x463c40` and `bin:0x463580`; the latter matches stock glyph quads and `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA`. Stock Marble Blast `bitmapPng.cc:191-195` reads grayscale as `Alpha`, `gTexManager.cc:608-609` uploads `GL_ALPHA`. Botzin's own PNG decode and inherited alpha-test state remain unverified. See `docs/research/gft-fonts.md`.
- **Not fixed:** Shadow count cause is unresolved. The port precomposes on a canvas and blends into a linear scene target before output encoding; whether that causes the discrepancy is `HYPOTHESIS`. The implementation also still uses a texture per plate rather than the requested batched glyph atlas. No unsubstantiated threshold or visual fit was introduced. Independent item (3) comparison remains owed after the hook and rendering fix.
- **Gate:** `pnpm lint && pnpm format && pnpm typecheck && pnpm test` passed before this entry. A repeat after concurrent edits failed lint on five sorting errors in out-of-scope `apps/game/e2e/mvp.ts` (`work/t-115/gate-lint-2.log`), so its later stages did not run. Attempt 1's independent `test:e2e` passed; no e2e rerun in this attempt.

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

## Independent comparison, attempt 3

2026-11-07, re-architect. I wrote none of the change. **Item (3): PASS by the 95% rule (b); the ink-box/shadow route
(a) fails on the shadow count.** Scratch: `work/t-115/review3/` (`measure.txt`, `cols.txt`, `edges.txt` from the
`work/t-115/review/` scripts unchanged; new `parity.py` and `parity.txt`; run with `python3 -I`). Masks and boxes as in
the first comparison.

- **Capture.** Attempt 3's command re-run under `flock work/.e2e.lock` into `work/t-115/review3/p800.png`: byte-identical
  to `work/t-115/attempt3-final.png` (MD5 `3980290d…`), newer than every changed renderer file.
- **Text exact, colour same.** Glyph column runs at 800 match the original's on every column (`cols.txt`; the original's
  `r` splits into 402 and 404 only because BOX-downscaling blurs its middle column). Mean ink colour at 1024 (ink mask, T-109
  box): port (222.8, 219.9, 193.4) over 191 px, original (221.4, 217.8, 192.6) over 188 px.
- **(a) Ink box, 1024 (port stretched BILINEAR): PASS.** Both x 481..539, rows 304..316, 0 px off (BICUBIC 0 px, NEAREST
  1 px). **Shadow, T-109 rule at 800 (original BOX): FAIL**, 73 against 38 (range 31-45). At 1024 BILINEAR the count is
  58 against 58 (BICUBIC 81, NEAREST 127). The 800 maps in `measure.txt` show why: the port's native shadow column right of
  each vertical stroke, which BOX-downscaling the stretched original blurs above 70. Same domain artefact the first
  comparison reported; it is not a font difference.
- **(b) 95% rule, 1024, port stretched BILINEAR as in the first comparison: PASS.** Within 10% per channel: 100.00%
  (1330/1330) of the `edges.py` box x 476..545, rows 300..318, mean |diff| 1.70%, max 16/255; 100.00% (2990/2990) of the
  T-109 box (455,292)-(570,318), mean 1.88%. Other resamplers, reported for completeness: BICUBIC 93.91% and 97.32%;
  NEAREST 71.95% and 87.69%.
- **Grey as alpha: holds by measurement; no longer `HYPOTHESIS` at the pixel level.** `parity.py` rebuilds the label from
  `Arial_14.png` over the labels-hidden capture (`work/t-115/blend-check-background.png`) with attempt 3's display-space
  formula. Grey as alpha reproduces the port render (max |diff| 1/255 over x 355..444, rows 228..249) and scores 100.00% /
  mean 1.70% / max 16 in the `edges.py` box; the same sheet thresholded at 50% scores 90.45% / 3.52% / max 103 (T-109 box
  95.92%). The binary-mask alternative is rejected by the original's own pixels. Still unread: Botzin's own PNG decode
  path in the binary (attempt 2's `bitmapPng.cc` citation is stock Marble Blast), so cite this measurement, not the code.
- **For the author:** nothing owed for item (3). The 800/BOX shadow count stays an unstable measure (first comparison);
  the orchestrator may drop it from the Oracle line. Item (4) remains open per attempt 3's log (allocation test, e2e
  timing check); not checked here.

### 2026-11-07 orchestrator: status after attempt 3

Items (1), (2) and (3) PASS; (3) by the 95% route (100% of text-region pixels within 10% per channel at 1024x768,
text exactly `Player (1)`, ink colour matching; `work/t-115/review3/`). "Grey as alpha" holds by measurement. Item (4)
waits for T-125's in-progress `packages/sim` edits (Clippy, allocator test) to land, and for `test:e2e` on a quiet
host. Then: re-bless `test:classic` row 1, close, and commit with T-117's app seam.

### 2026-11-07 orchestrator: blocked at 3/3

Item (4) FAILS: `flock work/.e2e.lock pnpm --filter @botzin/game test:e2e` on a quiet host (no other worker running)
prints `FAIL [dev] match: real time drives the fixed 32 ms loop ... 63 ticks from 2017 ms fed in 4050 ms elapsed`
(`work/t-115/e2e-final.log`). The loop gets half the real time, so frames are slow or the feed is clamped; attempt 3
saw it before and after its own change. Items (1)-(3) pass. Moved to `blocked/` and handed to `re-architect`: find
whether the regression comes from T-115's renderer changes (compare with `HEAD`, which has T-125 and T-130 but not
T-115's renderer files) and fix the cause.

## re-architect: item (4) e2e timing, cause and fix

2026-11-07, re-architect. Scratch: `work/t-115/arch/` (logs, captures, byte-for-byte backup of the working tree).

- **What "fed" means.** `match-engine.ts` feeds each animation frame `min(delta, MAX_FRAME_MS = 250)` to the fixed
  loop, and `e2e/match.ts` step 6 needs `fed >= 0.5 * elapsed`. Fed below half of elapsed means frames longer than
  250 ms, so the check measures frame cost.
- **Attribution.** I restored HEAD's versions of the T-115 files (`git checkout HEAD --` for `astro.config.mjs`,
  `match-engine.ts`, `nameplate*.ts`, `Game.tsx`, and moved `gui-font*.ts` out), ran the locked `test:e2e`, then
  put the working tree back and checked it against `work/t-115/arch/backup.sha256`. HEAD: `PASS game e2e`, 2517 ms fed
  in 4051 ms, 12 frames (`e2e-head.log`). Attempt 3: 1517 to 2017 ms fed, 8 to 10 frames. **Cause:** HEAD already
  draws the dev match at about 3 fps in the e2e browser (about 340 ms a frame, 0.62 of the 0.5 floor). Attempt 3's
  text added two full-frame `viewportTexture` copies per glyph batch per plate. Each copy ends the render pass,
  copies the target and restarts the pass (r186 `WebGPUBackend.copyFramebufferToTexture`). That costs about one
  frame in four, which takes the check under the floor. Attempt 1's single canvas texture per plate had passed (2267 ms).
- **Fix (`nameplate.ts`, `match-engine.ts`).** No framebuffer copy. Each plate's text is one geometry and one draw:
  every glyph of the black copy, then every glyph of the colour copy shifted one pixel up and left (`bin:0x4e5660`),
  with a `shade` attribute. WebGPU blends the primitives of a draw in order, so overlapping glyphs need no batch
  split. These draws write premultiplied display values (`colour * a`, `a`, with `a` = sheet grey × opacity) into a
  `HalfFloatType` overlay target. Successive source-over blends compose into a single one, so one composite
  `L.rgb + D * (1 - L.a)` gives the same result as blending each glyph into the frame in order, as the original's
  `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` does (`bin:0x463580`). `plates.render(renderer)` runs after
  `pipeline.render()` in `draw` and in `readFrame`. It composites with fixed-function blending straight onto the
  already encoded 8-bit target. It covers only the union of this frame's plate rectangles, and it does nothing on a
  frame with no text. As with r186 `RenderPipeline.render`, it renders with no tone mapping and the working colour
  space, as a `QuadMesh`, so no MSAA and no framebuffer target are involved. The text now goes over the encoded
  frame, after any future post-processing, like the original's GUI over its 3D view. The overlay target is created once and freed
  in `dispose`; `update` and `render` allocate nothing. The glyph mesh is rebuilt only when the plate key changes.
- **Image.** The attempt-3 capture command, re-run into `work/t-115/arch/capture2` (same scenario): the readback
  plate region (`capture2-region.json`) is identical to `attempt3-final-region.json`. In the screenshot's text box
  (355,228)-(445,250), 24 pixels differ by 1/255, which is 8-bit blend rounding (`capture2.png` against
  `attempt3-final.png`). Item (3)'s measurements still hold.
- **Results.** Locked `test:e2e` three times after the fix: `PASS game e2e` each time, 2267, 2283 and 2517 ms fed
  (`e2e-fix-1.log` to `e2e-fix-3.log`; the last two are on the final code). `test:classic --rows 5`: PASS, 12 pass
  (`classic-5.log`). `turbo run lint typecheck test --filter=@botzin/game` and `pnpm format`: exit 0
  (`gate-game.log`). The full completion line fails outside T-115: `@botzin/sim#typecheck` (rustdoc
  `replay_step` links to a private item, `packages/sim/src/ffi.rs:676`), and `@botzin/sim-derive#lint` (cargo-machete:
  unused `botzin_log`). Both come from another worker's uncommitted edits (`packages/sim/src/net/replay*.rs`,
  `tooling/sim-derive/`) (`gate.log`, `gate-scoped.log`).
- **Owed, outside my write paths.** `docs/research/gft-fonts.md` lines 62-72 still describe attempt 3's
  viewport-copy blending. Replace that paragraph with the overlay composite above. `gui-font.test.ts` now checks the
  single-draw order (black quads first, each one pixel right and down of its colour quad) instead of batch splitting.
- **Margin.** The check stays marginal on this host even at HEAD (0.62). That is the software-speed match frame, not
  T-115. A faster e2e adapter or a cheaper dev match frame is separate work.

### 2026-11-07 orchestrator: closed

PASS. (1) and (2) as before; (3) by the 95% route (independent comparison 3); (4) `test:e2e` passed three times under
the lock after the re-architect's fix (one draw per plate into a display-space overlay blended once, no frame
copies; `work/t-115/arch/`), `test:classic --rows 5` passes, and the game workspace's lint, format, typecheck and
test exit 0. The repo-wide completion line fails only on T-135's in-progress `packages/sim/src/ffi.rs` and
`tooling/sim-derive`. `test:classic` row 1 re-blessed from this tree (`work/t-115/bless.log`). Rendering paragraph in
`research/gft-fonts.md` updated. Follow-up: the dev match draws at about 3 fps in the e2e browser even at HEAD, so the
timing check has little margin (T-138).
