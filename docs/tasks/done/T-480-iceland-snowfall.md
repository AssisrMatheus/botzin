# T-480: Iceland snowfall and flake contact

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** Inspect the Iceland match precipitation path and its GPU output against the original frame cited in T-196. PASS when stable per-flake variation produces visibly different sizes and falling motion, ground and bot contact shows no liquid splash, and the rain path on rain maps retains its existing behavior. Check both Classic and modern rendering where they use different paths.
- **Attempts:** 3/3
- **Depends on:** T-196

## Objective

Render Iceland's precipitation as the game's white cartoon snow, including the owner's requested variation in size and weight.

## Done when

- [x] The snowfall, contact and rain regression checks pass.
- [x] In a running match, snowfall tracks the current simulation wind direction and strength across wind changes. Flakes already in flight keep their positions at the transition, and their drift still varies with mass.
- [x] A fresh validator checks the evidence and runtime path.

## Notes / evidence

T-196 identified HeavyRain as the datablock behind the original white flakes. The owner requested varied flake sizes and weighted motion on 2026-11-21. Keep artistic choices distinct from recovered values.

## Attempt log

### Attempt 1 (2026-11-21, re-analyst)

- **Tried:** Rendered Modern Iceland snow with an instanced TSL vertex shader and analytic white alpha spots fitted to the original atlas. Exposed size spread and sway through the particle levers. The pool and mission wind and speed survive quality switches. Classic uses the original texture.
- **Oracle:** `work/t-480/check.ts` drives a normal match through Classic, Low, High, Ultra and Classic again. Each level draws 1,500 flakes. Every Modern read reports one snow object, zero rain splashes and no liquid weather stage. High and Ultra use soft depth contact. The full Ultra shot harness also passed all six checks on NVIDIA Ampere.
- **Output:** `work/t-480/high.png` and `high-later.png` show the flake field 128 ms apart. Compared with `work/t-185/original/frames/snow_rock-real.png` for spot shape. Camera and weather seeds differ. Original measurements and the trace with zero splash draws are in `work/t-480/evidence.md`.
- **Learned:** Iceland is the only shipped mission with precipitation. A synthetic mixed-weather regression checks the rain streak count, far sheet, splash pool, weather stage and teardown.
- **Next:** Independent validation.

### Attempt 2 (2026-11-21, re-analyst)

- **Tried:** Integrated the live sky wind up to each simulation tick and fractional draw. Both looks advance the same GPU positions by that distance divided by each drop's mass. A restart clears the pending wind. The HUD and projectile use the positive sky vector, while precipitation negates it at `bin:0x50c8f0`.
- **Oracle:** `work/t-480/wind.ts` reads the actual match GPU storage across Iceland's scheduled roll at tick 3986, after a HUD restart in Classic and High. Speed changes from 5 to 6 and the X direction reverses. The readback compares every surviving flake against the four-tick piecewise displacement, accounting for camera-box wrap.
- **Output:** `work/t-480/wind-match.log` records the compared counts, mass ranges, maximum position error and WebGPU adapter. `work/t-480/wind-unit.log` covers reversals, calm, fractional draws, repeated draws and restart. The mixed-weather tests retain the rain effects.
- **Next:** Independent validation. Repository-wide lint has four sorting errors in `particle-layer.ts` and `environment.ts`. Whole-tree formatting also reports pre-existing differences.

### Attempt 3 (2026-11-21, re-analyst)

- **Tried:** Applied the owner's positive horizontal sim wind to snow travel and velocity-oriented drawing in Classic and Modern. Liquid precipitation keeps the recovered sign. The GPU advances existing positions by accumulated travel divided by mass.
- **Oracle:** `work/t-480/wind.ts` reads the match HUD independently of the renderer. It measures GPU positions on each side of the roll and across the render interval that contains both winds. Each surviving flake must have positive projection on the expected vector and match its displacement after mass and box wrap. The check also requires a stronger measured wind and a reversal on the X axis.
- **Output:** `work/t-480/wind-positive-match.log` records Classic and High on NVIDIA Ampere at tick 3986. Across all three intervals at least 1,484 flakes survived per look. Maximum displacement error was below 0.000016 world units, and the measured mass-adjusted speeds were 5 and 6 before and after the roll.
- **Next:** Independent validation.

### Validation (2026-11-21, Codex Astra re-architect) - FAIL

- **Routing and contact — PASS on the shipped Iceland match.** Recomputed the RTX 3070 routing key
  `3d800e7e-a13ef28296a56236`. Its `t480-routing.result` covers Classic, Low, High, Ultra and the return to
  Classic with 1,500 drops throughout. Modern reports one snow pool, zero splashes and no liquid stage. Depth
  testing applies in both looks, with soft contact in High and Ultra.
- **Size and falling motion — PASS.** Viewed the T-196 reference `work/t-185/original/frames/snow_rock-real.png`
  and the Classic, Low, High, High-later and Ultra captures in `work/t-480/wind/`. The frames show soft white
  spots of visibly different sizes over the bot and terrain. The High pair shows motion. Classic keeps its sampled
  atlas tile and speed for a flake's life. Modern derives radius and sway amplitude from its stored fall speed.
- **Live wind and continuity — PASS.** Recomputed key `3d800e7e-92c8daddb405355e` for `t480-wind-match.result`.
  Inspected `work/t-480/wind.ts`: expected displacement comes from the match HUD at each tick. Actual displacement
  comes from GPU storage, with mass and box wrap accounted for. Across tick 3986, 1,485 Classic and 1,500 High flakes
  survived the two-tick interval spanning the reversal. Maximum component error was below 0.000016 world units.
  Both looks followed the positive vector as speed increased from 5 to 6 after restart.
- **Rain, cost and teardown — PASS for the reviewed paths.** The synthetic mixed-weather test checks Ultra's
  40,000-streak request, far sheet, 4,096 splashes and weather stage, then zero owned resources on returning to
  Classic. Liquid drops retain their wind sign. Snow uses one instanced pool, reuses its tick/draw scratch storage,
  unregisters the look callback and disposes the pool with the world. Timing was not measured.
- **Citations and checks.** Confirmed `iceland.mis:640-657`, `environment.cs:1-8` and `game.cs:1483-1507` in
  the decompiled scripts. Recomputed suite key `3d800e7e-5d7848a18fe09aea`: 105 focused tests passed, full tests
  passed and all 56 typecheck tasks succeeded. Doc-links reported `PASS doc-links check: 6841 citations in 1374 files, 409 Covers entries, 0 broken`.
  All four repository lint errors are in untouched files. Of 87 format warnings, only
  `docs/modern-rendering/time-of-day-weather.md` overlaps the diff, and its HEAD version also fails formatting.
- **Diff and verdict — FAIL.** `map-environment.ts:529` encodes Iceland and the object name Rainz in a TypeScript
  lookup. Identical HeavyRain data under a different object name takes the liquid path, enabling wet ground and
  splash rings in Modern. The repository's generic-map rule requires this distinction to come from content.
  Move the classification to precipitation data or authored content metadata, consume it in the generic reader,
  and check a renamed snow object alongside a genuine liquid object before closure.

### Escalation (2026-11-21, re-architect)

- Replaced the mission/object lookup with authored atlas metadata in `snow-atlases.json`. The generic reader
  resolves the object's datablock and uses its pack-relative drop texture. The white dot atlas is evidenced in
  T-196. Both the fetched development content and hash-checked release content reach this reader in `loadSimFiles`.
- The mixed-world test loads a renamed mission, object and datablock with the original snow art, plus a second object
  retaining the original names but referencing the shipped `deathrain` texture. It checks the parsed fields, the
  match's snow and liquid attachments and the wind delivered to both drop sets.
- Checks on `3d800e7e-77542dd3497eb42b`: 105 focused tests, 28 development/release boot tests, the full test
  suite, all 56 typecheck tasks and doc-links passed. Whole-tree lint and format reproduced the validator’s four
  sorting errors and 87 format warnings.
- Real NVIDIA Ampere routing passed all five selections (`3d800e7e-466473ebccb60d1a/t480-routing.result`).
  In the GPU readback at tick 3986, 1,485 Classic and 1,484 High flakes survived the reversal interval. Their
  mass-adjusted displacement followed the positive HUD vector with maximum component error below 0.000016 world
  units (`3d800e7e-cb2ebcf5c8e54d2e/t480-wind-match.result`). Ready for independent revalidation.

### Validation (2026-11-21, Codex Astra re-architect recheck) - PASS

- **Content and boot.** Confirmed the HeavyRain atlas in `environment.cs:1-8` and the 1,500-drop Rainz object
  in `iceland.mis:640-657`. The Iceland development content and both local CDN sim releases contain that same
  object, datablock and texture. Both branches of `loadSimFiles` pass their parsed content to the same reader.
  Its snow decision uses the resolved atlas listed in `snow-atlases.json`.
- **Mixed weather.** The regression builds a renamed map, snow object and datablock alongside Rainz using the
  shipped deathrain texture. It checks the parsed atlas, both match attachments and wind delivery. The liquid
  regression retains Ultra streaks, far sheet, splashes and teardown. Recomputed suite key
  `3d800e7e-77542dd3497eb42b`. All 105 focused tests and 28 boot tests passed. Doc-links reported
  `PASS doc-links check: 6840 citations in 1374 files, 409 Covers entries, 0 broken`.
- **GPU and frames.** Recomputed routing key `3d800e7e-466473ebccb60d1a` and wind key
  `3d800e7e-cb2ebcf5c8e54d2e`. The matching RTX 3070 records show 1,500 drops across all five selections,
  zero modern liquid splashes, and wind continuity across tick 3986 for 1,485 Classic and 1,484 High flakes
  within 0.000016 world units. Viewed the T-196 original and all five captures in `work/t-480/wind/`.
  The flakes vary in size and move between the High frames. The prior blocker is resolved.
