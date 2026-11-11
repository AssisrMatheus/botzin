# T-197: Frame of the port on `iceland` beside the original at 95%

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when every compared cell of the six `work/t-211/original/frames/{snow,snow_rock,icecrack}-{real,pink}.800.png`
  frames passes the cell rule (`docs/architecture/validation.md`, "Whole-scene frame comparisons use the cell rule", owner
  2026-11-11) against port frames rendered at 800x600 from the same `records/<shot>.json`, with the mask file saved
  beside the scores, and T-185's footprint look is checked on the pink frames; orchestrator runs the suites.
- **Attempts:** 1/3
- **Depends on:** T-193, T-194, T-195 (T-196 optional)

## Objective

Prove the snow map looks like the original, so footprints can be judged on it.

## Done when

- [ ] The oracle passes
- [ ] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- Reuse the T-185 capture worker's frames under `work/`; do not launch Proton.
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

- **Proposed tasks (T-197 attempt 2, 2026-11-10; not filed, the orchestrator files them).** Each is a gap the 95%
  comparison measured; numbers and frames in [`docs/research/second-map.md`](../../research/second-map.md), "Frame
  comparison (T-197)".
  1. **Near-terrain look on iceland** (filed as [T-206](T-206-iceland-near-terrain.md), 2026-11-10). The terrain is 13-30% of the compared pixels failing on every spot. The port is
     brighter near the camera (snow-pink ground (650,580) luma 204 against 180; snow_rock slope (600,560) 123 against 103)
     while the ice cliffs differ by +8 and the sky and mountains pass (grid cells 96-100%); blurring both frames
     (Gaussian 2 and 4 px) lifts the terrain band only from 46% to 52-56%, so it is not only texture sharpness. In
     `snow-pink` the near crest at the grid line y = -280 sits at row about 548 in the original and 505-520 in the port,
     although the port's mesh follows the heightfield (`iceland.ter` at y = -280: x 56 75.12, x 64 74.78, x 72 72.66) and
     the bot stands where the original's does: the original draws that crest about 0.4 lower (`HYPOTHESIS`: the terrain
     renderer's LOD or morph near the camera, `terrRender.cc`; not read in the binary). world_1's near ground passed at
     +-10% (T-103), so start from what iceland adds (material blend of `snow`/`snow_rock`/`icecrack`, the fog volume
     `I:35`).
  2. **Water specular on iceland** (filed as [T-205](T-205-classic-water-reflection.md), 2026-11-10). The water beyond the icecrack ledge (surface z 59.2, `I:473-474`) is 9-13% of the
     compared pixels failing: port luma 234 against 152 at (620,460) and 189 against 153 at (780,560). The port draws a
     broad sun glint the original does not show at sun elevation 15 (`I:51`). `water.ts:220-222` draws the specular pass
     with the null mask as white (`HYPOTHESIS` there); check `fluidRender.cc:839-843` against the binary.
  3. **Mission-area wire wall** (filed as [T-207](T-207-mission-area-wire-wall.md), 2026-11-10). `MissionArea.Texture = "base/data/textures/wire.png"` (`I:15`; world_1 `W:15`) is drawn
     by the original as a green grid wall on the area's edge (x = 144 on iceland, `Area = "-176 -408 320 320"`, `I:10`):
     `snow_rock-{real,pink}.png` show it to the right (4% of the compared pixels). The port draws nothing
     (`scene-objects.test.ts` `COVERAGE.MissionArea` cites stock, which has no `prepRenderImage`). The binary's
     `MissionArea` fields are stock plus `hardCeiling` and `bottom` (strings `0x3249e8..0x324a28` of
     `work/unpacked/botzin.patch.exe`); `Texture` is not among them, so who draws the wall is still to find.
  4. **Frame alpha under the trajectory aid and inverse-alpha particles** (T-200 follow-up; filed as
     [T-208](../done/T-208-frame-alpha-aid-particles.md), 2026-11-10). Measured below (attempt
     2): the aid lowers the frame alpha to 0.749 and darkens 790 px by 16 luma on average (max 29). The fix is T-200's:
     keep the destination alpha (`blendSrcAlpha Zero`, `blendDstAlpha One`) in `trajectory-aid.ts:197-199` and in the
     `useInverseAlpha` branches of `particle-layer.ts:232-235` and `smoke-trail.ts:280-283`. Classic goldens that show
     the aid change, so it needs its own viewed re-bless.
  5. **Footprint on icecrack** (filed as [T-209](../done/T-209-footprint-icecrack.md), 2026-11-10). On snow_rock the port's print core matches (darkest 7x7 luma over the ground median 0.30
     against 0.32); on the icecrack ledge it is fainter (0.57 against 0.39) with the same texture, blend and alpha
     (`footprint.png` texels about 8 grey, alpha up to 191). Cause not found; look at it after item 1.
- **Camera of the original frames (T-206, 2026-11-10).** The T-185 frames are later than their `cam` records (print 6
  in `snow-pink.png` was added after the record), so the port frames were shot from a camera up to about 0.9 units
  behind. The owner approved a recapture: [T-210](../blocked/T-210-iceland-recapture-synced-camera.md), continued as
  [T-211](../done/T-211-original-single-frame-traces.md) (one apitrace frame per shot, windowed 800x600). Re-score every spot on its
  frames.
- **The cropped "nd" label is scenery, not HUD (attempt 2).** It is the end of "Green Land" on the `advertise` texture
  (`work/assets/data/shapes/scene/advertise.png`) of the second `outdoorflash` `StaticShape` at `-117.649 -150.242 110`
  (`I:733-739`), seen from the spawn chase camera (122.7, -380.7, 72.7) looking +y: `match.screenOf` puts its origin at
  ndc (-1.042, 0.216), pixel (-21, 301), just past the left edge. It stays with the HUD hidden
  (`work/t-197/frames/nd-nohud-46.png`) and no DOM element covers it. The original places and draws the same shape, so
  no fix; no original frame from that camera exists to compare it.

## Questions

## Attempt log

### Attempt 1 (2026-11-09, stopped by the orchestrator at session end, no Attempts bump)

Started 21:39 (Opus, high). At 21:53 it had written `work/t-197/capture.ts` and was capturing the port on `iceland`;
no comparison frame, score or code change existed. Stopped when the owner closed the session. Next attempt: reuse
`work/t-197/capture.ts`, the spots and camera in the T-185 task, and the original's frames in
`work/t-185/original/frames/`. An unfinished, untracked `tooling/frame-compare/` from this attempt is in the tree; finish or replace it. Scope unchanged: the 95% compare on the three snow spots, the T-185 footprint look,
the cropped "nd" label at the left edge below the player list (`work/t-195/frames/iceland.png`), and whether smoke
trails, the trajectory aid and particle layers darken like the haze band did (T-200 note).

### Attempt 2 (2026-11-10, re-analyst): oracle FAIL, every gap measured; no port code changed

- **Tool.** Finished `tooling/frame-compare` as a Rust crate (`Cargo.toml` member and default member, `package.json`,
  `turbo.json`, CLI `src/main.rs`, `tooling/index.md` entry, `pnpm-lock.yaml` importer): per-pixel tolerance 24 per
  channel (T-154's 24 LSB), named rectangle masks, key colours, a speck mask, a grid, the bias, diff and side-by-side
  PNGs; `region` prints means. No existing tool computed the 95% share with masks (`tooling/index.md`). Gates: `pnpm
--filter @botzin/frame-compare lint`, `typecheck`, `test` exit 0 (6 host + 6 wasm tests), `rust-gate inputs` PASS,
  `cargo fmt --check` clean (`work/t-197/tool-*.log`).
- **Port frames** (`work/t-197/capture.ts`, agent-browser muted, dev server on its own port, started and stopped; no
  Proton): a fresh `?match&debug&clock=manual&map=iceland` per spot, the active turn's bot (`cameraState().modeTurnClient`;
  attempt 1's W-test picked the wrong bot, `walk-debug.ts`), placed at the T-185 start, turned to +y, 1500 ms, `W` until
  the original's bot y at the frame (snow -280.75 against -280.92, snow_rock -296.91 against -297.01, icecrack -244.88
  against -244.94), the camera frozen at the original's `cam` record (`snow-pink`, `snow_rock-*`, `icecrack-pink`) or the
  port's chase camera (`snow-real`, `icecrack-real`; the port's chase offsets equal the original's records within 0.15),
  the blimp held at the original's movie time (anchor 35.3 s from the hull at (760,228) in `snow-pink.png`, the others by
  the records' sim times). Frames: `work/t-197/port/*.png`; port | original | diff: `work/t-197/frames/<spot>-side.png`.
- **Scores** (tolerance 24, shift 0, HUD masks only; `work/t-197/frames/scores-hud.txt`): snow-real 66.92%, snow-pink
  67.06%, snow_rock-real 65.13%, snow_rock-pink 65.49%, icecrack-real 60.17%, icecrack-pink 72.32%. FAIL (95%). With the
  speck mask for snowflakes as well (`--specks 30 --speck-radius 8`; it also takes some bright terrain glints, so it is not
  the headline): 71.42, 73.66, 69.45, 69.75, 63.56, 76.32%. Diagnostic only, never a score: `--shift 1` gives 68.5-80.0%.
- **Masks** (both frames, 1024x768): `hud-top 0,0,1024,52`, `debug-tab 488,50,48,16` (port's Debug tab), `player-list
0,50,207,244`, `radar 843,63,170,170`, `speed 903,520,110,145`, `chat-text 22,569,225,66` (the text lines only; the
  translucent chat panel stays compared, the prints lie under it), `bottom-bar 0,675,1024,93`, `nameplate 466,298,90,28`;
  `snow-real` also the original's centre print `328,165,365,182` and `286,455,450,90` ("Get Ready Player!", "Row 2 of
  56"). HUD only: 261 466 px (365 876 on snow-real). No terrain, sky, shape or footprint rectangle.
- **Where the failing pixels are** (`work/t-197/attribute.py`, `frames/attribution.txt`, shares of compared pixels):
  terrain 12.9-30.0, water 9.3-12.8 (icecrack), wire wall 4.1-4.2 (snow_rock), bot 1.6-3.9 (walk pose and a 10-17 px
  offset; `HYPOTHESIS`: the frames were cut from the recording near, not at, the `cam` stop), blimp 2.2-2.9, sky 1.4-3.2 (unmasked
  flakes), field items 0.3 (icecrack-pink: the original shows a random item spawn). Sky and mountain grid cells score
  96-100%. Diagnosis per gap and the proposed tasks: Notes above, items 1-5.
- **Footprints (T-185 look item), on its own measure.** Port prints up close (`work/t-197/footprint.ts`, camera so the
  newest ground print lands where the original's visible print sits; `frames/footprint-port-*.png`): darkest 7x7 mean over
  the area's median, original against port: snow_rock 0.32 against 0.30 (same dark print); icecrack 0.39 against 0.57
  (port fainter); snow (port only) 0.63. The original's real prints are a clear dark grey-black print, not faint, on
  snow_rock and icecrack (`frames/footprint-snow_rock-crops.png`, `footprint-icecrack-orig-crop.png`). The `prev`-pose
  `HYPOTHESIS` (+0.254/-0.246) is 4 mm, under a pixel at these distances: the frames cannot show it.
- **Item 3, the "nd" label:** the `outdoorflash` billboard's "Green Land" texture at the left edge, not HUD (Notes).
- **Item 4, T-200 follow-up** (`work/t-197/alpha.ts`, `alpha-blimp.ts`, `alpha.py`: each state shot over a black and a
  white page; A = 1 - (white - black)/255; darkening = encode(A * decode(P / A)) - P, the opaque framebuffer of the
  original, `bin:0x5c9f30`): trajectory aid on world_1 (the a6 shot, trigger held 65 ticks): 790 px with A < 0.99, min A
  0.749, darkening mean 16.2, p95 27.9, max 29.3 luma; SingleCannon trail (particle layers, additive) at 700, 1000, 1400,
  2000, 3200, 4000, 4800, 6000 ms, side view with sky behind: 0 px; the blimp's smoke trail on iceland at the snow-pink
  camera (2985 particles): 0 px. Explosion smoke (`useInvAlpha = "1"`, e.g. `explosion_groundminor.cs:12`) takes the same
  custom path as the aid but was not in frame. Sheets: `frames/t200-*.png`. No fix (scope).
- **Checks.** No file under `apps/` changed, so no game check was needed. Prettier on the touched docs. No browser,
  dev server or Wine process of mine is left (two `astro dev` servers started at 07:10 by others were left alone).
- **Next:** the oracle cannot pass until items 1-3 of the Notes are fixed (terrain alone fails 13-30% of the pixels).
  Re-run `bun run work/t-197/capture.ts` and `bun run work/t-197/compare.ts` after them.

### Owner review (2026-11-11, T-215 scores)

- All six spots fail on 2-6 cells under the cell rule (`work/t-215/scores-v6r14/`). Gaps left, each with its task: shadows (T-216), sky near
  the sun (T-217), wire-wall colour (T-207), skybox on the wall shots (T-218), footprint (T-219, then T-209). Re-score
  when they land.
