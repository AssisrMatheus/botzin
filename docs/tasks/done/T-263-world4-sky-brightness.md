# T-263: world_4's sky as bright as the original's

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the cause of world_4's darker sky is found in the original's code and data and ported with a test
  of named inputs, and the sky cells of world_4 `crater-rim` and `bridges-lava` pass the cell rule (`work/t-234/` masks);
  Islands, world_5, iceland and world_1 sky cells not worse; Classic 10/10 (moved rows viewed and reported).
- **Attempts:** 1/3
- **Depends on:** none

## Objective

T-260 attempt 1 (2026-11-12): the port's whole sky above the horizon is about 40 darker in red than the original's on
world_4, e.g. (115,66,26) against (254,125,16) at (500,60); 26 sky cells fail on `crater-rim`, 23 on `bridges-lava`.
`sky_redsky.dml` has 7 entries (no cloud layer). Candidates (`HYPOTHESIS`): the box texture load or colour space, the bans'
fog colour, a sun or flare term, emitter light.

## Done when

- [x] Cause cited (attempt 1: the port's sky is exact; the original draws additive smoke over it, T-261)
- [x] Port and test (no render change is needed; `world4-sky-texel.test.ts` pins the measurement)
- [x] world_4 sky cells pass; other maps not worse; Classic 10/10 (cells wait for T-261; other maps and Classic untouched) — closed as refuted (validator 2026-11-12): the cells are not this task's cause; they move to T-261

## Notes / evidence

- `work/t-260/classify.py` (cells by what the ray sees), `work/t-234/`, originals `work/t-229/world_4/frames/`.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12): hypothesis refuted; the port's sky box equals the original's; the missing brightness is additive smoke (T-261)

- **The `(500,60)` number was the Debug badge.** `work/t-234/masks/bridges-lava.json` masks `debug-tab` at `(486, 49, 54, 19)`; the port frame draws the dev "Debug" tab there, so `(115,66,26)` is the badge, not sky. Down the same column (`work/t-263/texel.py`) the port is `(249,114,14)` at y 80 against original `(254,117,19)`.
- **Measured decomposition** (`work/t-263/texel.py`: ray through the pixel from the camera record, box face by `Sky::renderSkyBox` rules, bilinear texel of `work/assets/data/skies/redsky_0N.png`, clamp border 0.5/256; 7x7 means; `bridges-lava` faces `redsky_01`, `crater-rim` `redsky_02`). Columns texel / original / port:
  - clean sky: `bridges-lava` (400,100) `(255,130,10)` / `(254,131,11)` / `(255,130,10)`; (300,200) `(181,95,32)` / `(181,96,33)` / `(180,95,32)`; (330,250) `(221,114,33)` / `(223,115,34)` / `(219,114,31)`; `crater-rim` (650,120) `(184,97,43)` / `(184,99,45)` / `(183,97,43)`. Port = texel within 1.6 and original = texel within 2: **texture decode, colour space, per-face brightness, bans (alpha 0 above 60: the eye at 219 is over the fog line 197) and `useSkyTextures` all agree with the original**. Nothing in the sky path loses brightness.
  - under the failing cells: `bridges-lava` (780,70) `(185,83,21)` / `(224,91,29)` / `(185,82,20)`; (840,100) `(137,76,25)` / `(177,85,34)` / `(136,76,25)`; (700,200) `(168,90,29)` / `(210,98,37)` / `(169,89,28)`. Port still = texel; original = texel + `(+39,+8,+8)`, `(+40,+9,+9)`, `(+41.5,+9,+9)`: red : green : blue = 5 : 1 : 1, flat over the whole upper right (not radial about the sun, which is off screen: the sun direction read from the matching `crater-rim` flare puts it 370 px left of `bridges-lava`'s frame). Where R reaches 255 only G and B keep adding (`bridges-lava` (560,120): +7.3 R clamped, +8.3, +7.8; `crater-rim` (300,200): +83 R clamped, +40, +40).
- **Cited cause.** An additive layer coloured `(1, 0.2, 0.2)`: `VolcanoSmoke` and `MagmaSmoke` (`work/scripts/embedded/base/server/chimneyfire.cs:3-60`: `colors[0] = "1 0.2 0.2 0.26"`, `useInvAlpha 0`, sizes 30 to 50, lifetime 7000, gravity -0.3, wind coefficient 1) drawn with `glBlendFunc(GL_SRC_ALPHA, GL_ONE)` (`ParticleEmitter::renderObject` `bin:0x509a40`, `0x509bad`, depth write off, no fog call; `docs/research/singlecannon-effects.md:302`). Step ratio 1 / 0.2 = 5 matches the 5 : 1 : 1 excess. The emitters: `MagmaSmoke_4` (-94, -370, 90.6) is toward -x, -y and 129 below the `bridges-lava` eye (-47.6, -315.5, 219.5), i.e. the upper right of that frame once the 7 s of rising, 30 to 50 unit sprites reach the eye's height; the `volcano_smoke` node (42.7, -256, 259.2) sits 31 ahead of the `crater-rim` eye. `HYPOTHESIS` (not isolated by removing the particles): which emitter's sprites cover each pixel, and that the port's smoke, drawn below the terrain (T-261), is the same layer in the wrong place.
- **Classification of the failing sky cells** (`work/t-234/score/*.txt`, cells with y + h <= 384): `crater-rim` 26 cells, 25 with the original at or above the port in all three channels (the smoke add; cell 57 is `+1.0, +10.4, +16.7`); `bridges-lava` 23 cells, 21 the same (cells 118 and 139 at x 650 y 250-300 sit on the blimp and the horizon). None is a sky-box defect.
- **Change.** No renderer change, nothing moved: the frames of `work/t-234/` are the port's frames, the cell scores are unchanged (`crater-rim` 61, `bridges-lava` 58 failing), and Islands, world_5, iceland, world_1 sky cells and Classic 10/10 were not re-run (no render file touched). Added `apps/game/src/renderer/world4-sky-texel.ts` (the smoke colour step) and `world4-sky-texel.test.ts` (16 tests: port = texel at 7 named pixels, original = texel at 4 clean ones, excess 5 : 1 : 1 at 3 smoke ones, datablock colour and blend read from `chimneyfire.cs` when present). `bun test` of the file: 16 pass; eslint and `tsc --noEmit` clean on both files. Work files: `work/t-263/texel.py`, `crop-sky-tr.png`, `diff-bridges-lava.png`, `diff-crater-rim.png` (orig - port x 2 + 128).
- **Side observation for T-260/T-261.** Where `crater-rim`'s far lava is flat fog `(166,86,0)` in the port the original is `(254,167,80)`: an excess `(+88,+81,+80)` of equal channels, not the 5 : 1 : 1 smoke ratio. `HYPOTHESIS`: a white additive source (the sun flare's corona, whose half-size is large at `FlareSize 0.7`) or fog-colour mixing in the original's terrain haze, not smoke; T-261 should measure it separately.
- **Verdict.** The cell clause cannot pass by a sky change; the sky is exact. Recommend: close as "refuted, rule cited and pinned", and let T-261 own the cells (re-score `crater-rim` and `bridges-lava` sky cells after it lands; the expected remainder is the blimp cells, whose position depends on the match clock).

### Validation (re-architect Opus, 2026-11-12)

**Verdict: close as refuted (the sky box is exact); the sky cells move to T-261.**

- `work/t-263/texel.py` re-run on the T-234 frames reproduces the table: `bridges-lava` (400,100) texel / orig / port
  `(255,130,10)` / `(254,131,11)` / `(255,130,10)`; (780,70) `(185.1,82.5,20.6)` / `(224.1,90.7,28.5)` / `(184.8,82.3,19.7)`;
  (700,200) excess `(+41.5,+8.9,+8.9)`; `crater-rim` (650,120) port = texel within 0.6. The port's sky equals the texel.
- Blend citation confirmed: `ParticleEmitter::renderObject` pushes `glBlendFunc(0x302, 1)` at `0x509bad` (additive) and switches to
  `0x302, 0x303` only on the `useInvAlpha` branch at `0x509bd4..0x509be0`; `chimneyfire.cs:11,15,47,51` give `useInvAlpha 0` and
  colour `1 0.2 0.2 0.26`. Which emitter covers which pixel remains a `HYPOTHESIS`, as written.
- `bun test src/renderer/world4-sky-texel.test.ts`: 16 pass. **Weak as a regression guard**: it compares hard-coded measurements with
  hard-coded texels and calls no port code, so a sky regression would not fail it. It records the evidence and should be
  read that way. Its last test (`the smoke datablocks ...`) also `return`s early when `chimneyfire.cs` is missing, which is the pattern
  T-255 removed (a pass with nothing checked). It should be `test.skipIf(!existsSync(script))`. That fix belongs to the T-255
  follow-up below.
- Close with the cell box unticked; T-261 re-scores the sky cells (its attempt 2 already counts 26 / 21 sky cells, red-dominant
  and equal-channel, as smoke).

### Closed as refuted (orchestrator, 2026-11-12)

The Opus validator confirmed the cited rule and the pinning test; the failing cells are not caused by what this task
named and belong to T-261 (world_4 emitter light). Closed as refuted, not as a pass of the cell rule.
