# T-467: Modern look calibration against the reference frames

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** `frame-compare look` (T-467) over the four kitchen sinks at the bot pose, every setting `ultra`, after a
  400-frame settle (`e2e/modern.ts --mixes ... --mix-settle 400`), against the reference sheet
  (`work/modern-rendering/finals.jpg`, 640-px tiles, UI cropped): PASS when each sink's p5 luma is at most 70 % of its
  before value, its mean saturation is no lower than before, and none clips more than the reference (p99 at most 250);
  plus the all-`classic` `feature:caster` frame byte-identical before and after. A `HYPOTHESIS` for "looks like the
  reference": the owner's eye is the final judge (95 % look rule does not apply to a different game's frames).
- **Attempts:** 1/3 (rounds 1-4 of one attempt)
- **Depends on:** T-457 (ADR 0051), T-458, T-462, T-464 (all READY FOR VALIDATION under T-450)

## Objective

The Modern all-highest frame reads like the reference frames (deep darks, local contrast, a strongly coloured sun over a
low ambient, fog that tints the distance without veiling the playfield) instead of washed, with the cause of each lift
fixed at its source and every value an authored, cited look value.

## Done when

- [x] A reusable measure: `frame-compare look` (luma p1/p5/p50/p95/p99, mean, HSV saturation, 8x8 local contrast,
      share below 32), tests in `tooling/frame-compare/src/lib.rs`, listed in `tooling/index.md`
- [x] The measured gap, before and after, in the table below and in `docs/modern-rendering/reference-frame.md`
      ("Look calibration")
- [x] Structural lifts found and fixed at the cause (below)
- [x] Defaults written back to source; ADR 0051 amendment for exposure and saturation
- [x] Before/after sheets of the four sinks beside the nearest reference frames; low and medium mixes sheet; the
      metalworld_2 material sheet; the all-classic identity check
- [ ] Owner review of the sheets (the look is the owner's call)

## Notes / evidence

See the Attempt log; the durable values are in `docs/modern-rendering/reference-frame.md` "Look calibration".

## Questions

- 2026-11-20: per-map fog taste (a denser coloured band at distance and height fog low in valleys, the owner's
  2026-11-20 note) needs per-map height values (terrain ranges, shot distances) this pass did not author. Proposed as a
  follow-up: a `modernFog` row per map in `world-fog-layers.ts` (start, ceiling and falloff, max opacity, in-scatter
  saturation), swept per map on the `sky` pose with a far target.

## Attempt log

### Attempt 1 (re-architect, 2026-11-20)

**Measured first.** `frame-compare look` (new, T-467) on the reference sheet's eight tiles and the four sinks (frames
`work/t-450/fix-a/m-allultra1/`, reproduced in `work/t-467/before-ultra/`). The owner's read held: reference outdoor
p1 14 to 25, p50 45 to 113, saturation 0.28 to 0.46, local contrast 9 to 13, 2 to 19 % of pixels below luma 32; ours
p1 45 to 128, p50 124 to 190, saturation 0.03 to 0.28, nothing below 32.

**Diagnosed by switching terms off** (world_1 sink, real GPU, `work/t-467/frames/w1-*`): bloom, fog, the volume air:
small; the sky ambient and probes: p50 190 to 114, p1 71 to 32. The output curve has no raised toe (0.002 scene to luma
12). Three structural lifts, fixed at the cause: the Classic light balance under the real-time model (new `look`
group: sun gain and hue saturation, the sky ambient level), the fog volume's 4-m soft edges veiling swamp's playfield
(now half a metre), and the uniform near-camera air haze (thinned). Exposure and saturation retuned (ADR 0051
amendment 1). Reflective materials retuned to the owner's taste note and tinted by the albedo's hue.

**Tried and rejected.** `look.sunSaturation` 2.5 (turned swamp's blue sun violet); `fog.sunWeightScale` 3 for a
coloured distance band (flooded the sky round the sun with white glare: the washed direction); a per-map exposure
(would erase the missions' relative mood; the night swamp stays darker than world_1 with one exposure).

**Harness note.** `e2e/modern.ts` takes its frame 20 frames after the pose, before the probe GI has baked: those frames
are darker and show a dark probe block on iceland. The proof uses `--mixes ... --mix-settle 300`. `--mixes` does not
reset levers between mixes, so every mix names all its lever values (`work/t-467/mixes.txt`).

**Result** (every setting `ultra`, bot pose, 300-frame settle, real GPU nvidia/ampere; `work/t-467/proof/`):

| Frame                  | p1  | p5  | p50 | p95 | p99 | Mean  | Saturation | Local contrast | Below 32 |
| ---------------------- | --- | --- | --- | --- | --- | ----- | ---------- | -------------- | -------- |
| reference park         | 14  | 23  | 51  | 119 | 192 | 60.7  | 0.418      | 13.29          | 0.147    |
| reference town         | 13  | 21  | 45  | 92  | 122 | 48.8  | 0.377      | 11.74          | 0.190    |
| reference vista        | 25  | 38  | 113 | 242 | 246 | 130.0 | 0.282      | 11.92          | 0.024    |
| reference harbour      | 19  | 38  | 95  | 178 | 205 | 98.9  | 0.313      | 9.06           | 0.029    |
| reference forest       | 20  | 29  | 68  | 195 | 202 | 85.2  | 0.456      | 7.39           | 0.101    |
| world_1 before         | 56  | 70  | 156 | 230 | 249 | 156.8 | 0.339      | 11.76          | 0.000    |
| **world_1 after**      | 39  | 45  | 106 | 210 | 238 | 119.3 | 0.348      | 9.93           | 0.001    |
| swamp before           | 131 | 140 | 203 | 251 | 251 | 198.8 | 0.102      | 7.64           | 0.000    |
| **swamp after**        | 96  | 105 | 178 | 239 | 242 | 176.2 | 0.143      | 9.27           | 0.000    |
| metalworld_2 before    | 96  | 111 | 168 | 200 | 222 | 162.3 | 0.278      | 7.13           | 0.000    |
| **metalworld_2 after** | 71  | 78  | 146 | 188 | 210 | 139.6 | 0.322      | 7.92           | 0.000    |
| iceland before         | 128 | 152 | 204 | 237 | 248 | 200.3 | 0.050      | 15.37          | 0.000    |
| **iceland after**      | 68  | 85  | 125 | 216 | 234 | 135.6 | 0.067      | 14.44          | 0.001    |

Oracle: p5 at most 70 % of before: world_1 45/70 (64 %) PASS, swamp 105/140 (75 %) FAIL, metalworld_2 78/111 (70 %)
PASS, iceland 85/152 (56 %) PASS; saturation no lower: PASS on all four; p99 at most 250: PASS. All-classic
`feature:caster` front, side, top: pixel-identical before and after (decoded RGB sha256 equal; `work/t-467/classic-before/`,
`classic-after/`). Low and medium mixes coherent with ultra (sheet viewed); metalworld_2 `low` fails only the
harness's anti-aliasing edge check (no AA at low), not a look check. metalworld_2 material sheet:
`work/t-467/frames/mw-sheet.png` (old, tinted, retuned, off: the plates stay matte-silver in all four).

**Still differs.** Ours stays brighter in the darks than the reference (p5 45 to 105 against 21 to 38): these sink poses
have little true shadow (the darkest 1 % on world_1 is grazing-lit texture, `work/t-467/frames/w1-v2.dark.png`), and
missing cast shadows are another agent's fix. Swamp: the water foam field clips to white and the cloud sky stays pale
(clouds and liquids owner); metalworld_2: the green sky and fog fill the frame, and at `ultra` the froxel volume hazes
the acid lake that `low` and `medium` show clearly. Per-map fog taste not built (Questions).

READY FOR VALIDATION (look values: owner review of the sheets).

### Attempt 2 (re-architect, 2026-11-21): round 2, per-map looks, shadows, cloud shadows, harness

On `c98a86f4` plus `modern-rendering` `87c0af41` laid over the tree as an uncommitted patch (the shadow guard; the
merge itself is the orchestrator's: my `e2e/modern.ts` and its spec overlapped it).

**Built.** Per-map look rows (`modern-look.ts` `MAP_LOOKS`, levers as multipliers): sun gain and saturation, ambient
level and hue, exposure bias, cloud light, ground bounce, zenith hue and shade, fog saturation, valley haze and volume
density; the match selects the row by map. Fixed at the source: foam lit without Lambert 1/pi and through a hard N.L
step (swamp's white sheet); the per-channel SH anchor greying the shade; the sky SH's bright lower half lighting side
and down faces (ground = 0.25 of horizon); cloud shadows shading the whole playfield (a light-function mask with a
capped share, owner rule 2026-11-21, sources in `clouds.md` "Ground cloud shadows"). Harness: `--mixes` awaits
`levers.reset()` between mixes (unawaited, it reset `graphics.*` under the next mix: low and medium measured identical,
the shadow guard returned null, and the sky library's LUT pipeline failed); every frame waits for `LIGHTING_SETTLED`
(BVH built, rebake scheduler idle, probes ready).

**Result** (`work/t-467/proof3/`, ultra, bot pose, fx off, real GPU; luma p1/p5/p50/p95/p99, mean, saturation, local
contrast; r1 = attempt 1's frames):

| Sink         | r1 p5 / p50 / sat | r2 p5 / p50 / sat | Shadow guard (ultra / medium / low) |
| ------------ | ----------------- | ----------------- | ----------------------------------- |
| world_1      | 45 / 106 / 0.35   | 50 / 114 / 0.33   | 0.799 / 0.625 / 0.774 PASS          |
| swamp        | 105 / 178 / 0.14  | 63 / 82 / 0.30    | 0.590 / 0.452 / 0.451 PASS          |
| metalworld_2 | 78 / 146 / 0.32   | 52 / 145 / 0.40   | 0.358 PASS                          |
| iceland      | 85 / 125 / 0.07   | 122 / 174 / 0.05  | 0.534 PASS                          |

Sheets (viewed): `work/t-467/sheet-r2-before-after-ref.png` (r1 | r2 | reference), `sheet-r2-fog-far.png` (far views),
`sheet-r2-low-medium-ultra.png`. All-classic `feature:caster` front, side and top pixel-identical before and after
round 2 (`classic2-before/`, `classic2-after/`). Tests 2002 pass; doc-links PASS. The two `low` mixes fail only the
harness's fps judgement (the low level's frame cap), not a look check.

**Open.** world_1 passes the guard only just (0.799), and the guard is unstable on one setting (0.74 to 0.94 in a
session): it moves the sun to 45 degrees and reads before the static sun shadow and probes rebake, so its "unshadowed"
pixel still holds the old static shadow (lit 107, unshadowed 47 to 97). `shadowCheck` should wait for the lighting to
settle after the sun moves (shadows agent). Darks (item 5): the shade now takes the sky's hue, but AO radius and contact
were not swept (the guard's noise hid their effect). world_4's row is unmeasured. The moving-patch frame check (two
frames shift by wind x dt) is not built; the mask moves by construction. metalworld_2's below-horizon green is the
Modern fog painting the sky; the zenith gradient shows only looking up.

### Attempt 3 (re-architect, 2026-11-21): round 3, stable guard, darks, abyss, effects, god rays, GPU

**Guard made stable.** `sink.shadowCheck` waits for the lighting to settle after each of its nine suns (the harness's
condition) and draws 32 frames before each read (a temporal history); the harness starts it and polls the result (it
outlasts one evaluation). Same settings: 0.377 and 0.378 (were 0.74 to 0.94).

**Result** (`work/t-467/proof4/`, real GPU, 2560x1440, fx off; ultra bot pose luma p5 / p50 / saturation):

| Sink         | p5 / p50 / sat (r2 → r3)  | Guard ultra / medium / low | GPU frame p50 / p95 (ultra) |
| ------------ | ------------------------- | -------------------------- | --------------------------- |
| world_1      | 50/114/.33 → 29/104/.36   | 0.339 / 0.191 / 0.196      | 5.94 / 6.52 ms              |
| swamp        | 63/82/.30 → 63/81/.30     | 0.568 / 0.454 / 0.450      | 7.23 / 7.47 ms              |
| metalworld_2 | 52/145/.40 → 44/147/.39   | 0.285 / 0.263 / 0.271      | 9.30 / 9.70 ms              |
| iceland      | 122/174/.05 → 121/173/.05 | 0.522 / 0.381 / 0.385      | 7.08 / 7.27 ms              |

Reference park p5 23, vista 38. world_1's darks now come from the baked terrain shadow on its foreground slope, which
the earlier frames took before the static sun shadow had baked. All under the 12.5 to 14.3 ms budget. The two `low` FAILs
are the harness's fps judgement (the level caps at 30), not the look.

**Changed.** `shadows.contactDistance` 0.95 (was 0.6; a test holds it under r187's 1 m); metalworld_2 `abyssShade` 0.3 (the
fog's in-scatter darkens on downward rays: `world-fog-layers-node.ts`); `emissive.effectGain` 1.2 (was 2) and
`emissive.additiveGain` 0.4 (was 1): the SingleCannon puff p95 246 to 227, its datablock blue kept (it is plasma, not
fire: orange would invent a colour the data does not have).

**Tried and left** (no measurable gain or worse): AO radius 2 / intensity 3; `look.ambient` x0.7 at ultra (the probes
carry the shade); `localLights.gain` 8 at dusk (the burst's light lands behind a ridge at the `fx` pose: unverified);
god rays (`volumetrics.sunScatter` 4, `beamAnisotropy` 0.85: a white glare over the sky and no shafts at world_1's sky
pose, nothing occluding the sun; left at the defaults, a `sunward` pose was not added).

**Not done.** The cloud-shadow wind check (two frames shift by wind x dt): not built; the mask reads the sky's own scroll
uniforms. metalworld_2's below-horizon view is still mostly flat green at the bot pose (the abyss only darkens toward the
nadir). world_4's row measured once (p1 11, saturation 0.64, lava blooms), not swept.

Sheets (viewed): `work/t-467/sheet-r3-before-after-ref.png` (r2 | r3 | reference), `sheet-r3-fx-day-dusk.png` (before
gains | after, day top, dusk bottom), `sheet-r3-sunward.png`. All-classic `feature:caster` pixel-identical before and
after round 3 (`classic3-before/`, `classic3-after/`). Tests 2002 pass, ESLint clean on the edited files, doc-links PASS.
No dev server or browser session of this task is left running.

### Attempt 4 (re-architect, 2026-11-21): round 4, Modern sun, god rays, per-map look, lava

On `modern-rendering` `df467b80` (fast-forwarded in `work/wt/modern-close`), uncommitted. Real GPU nvidia/ampere,
2560x1440, every setting `ultra`, 400-frame settle; evidence `work/t-467/r4/` (scripts, sweeps) and `r4/proof/`.

**1. Modern sun (ADR 0057, Proposed).** Per-map `sunAzimuth`/`sunElevation` in `MAP_LOOKS`; the real-time model lights
with it, Classic keeps the mission's (`scene-lighting.ts` `applySunDirection`, `modern-look.ts` `modernSunInto`); the
`sky` lever offsets move it alike; the flare and projected shadows read `liveSunDirection`, the Modern sky anchors at it
(`world.ts`), the `sunward` pose faces it. Mission to Modern: world_1 240/25 to 120/40, swamp 180/170 (= 0/10) to 0/28,
world_4 120/19 to 120/35, iceland 20/15 to -70/40, metalworld_2 59/45 kept. Guard fixes (harness, disclosed): the bot's
shadow is predicted from its own position by marching to the ground (`shadowLanding`: iceland's bot stands 1.1 m above
the ray's ground), a liquid box above the feet is ignored (world_4's lava block top is 30 m over the island), and a
second probe reads the largest wide caster's shadow against the ground beside it (`measureCasterShadow`).

| Sink         | Bot guard ultra / medium / low | Caster probe ultra (low, medium)                   |
| ------------ | ------------------------------ | -------------------------------------------------- |
| world_1      | 0.223 / 0.108 / 0.122          | skull 0.729 (0.699, 0.738)                         |
| swamp        | 0.666 / 0.485 / 0.512          | none in reach                                      |
| world_4      | 0.498 / 0.396 / 0.403          | ironbridge_12 0.673 (**0.883 FAIL at low**, 0.782) |
| metalworld_2 | 0.265 / 0.255 / 0.240          | none (platforms wider than 60 m)                   |
| iceland      | 0.284 / 0.253 / 0.270          | none in reach                                      |

**2. God rays: PARTIAL.** `features/volumetrics/god-rays.ts` (GPU Gems 3 ch. 13): quarter-res sky mask, quarter-res
radial march (12 taps, jitter), additive before the tone curve with an air term and a screen fade, Volumetrics
`medium`+; levers `volumetrics.godRay*`, debug views 5/6. Cost about 0.1 ms. The march shows beams from occluders
(`r4/gr-views.png`), the composed frame reads a halo, not beams (`sheet-r4-godrays.png`). Slat check: high 1.61, ultra
2.27 extra spread PASS (were 0.54, 0.49); medium 0.65 FAIL, the same with the god rays off (the march, not this pass).

**3. Look.** Per-map `contrast`, `outputSaturation`, `probeGain` (output transform, probe GI). Rows and the before/after
table: `docs/modern-rendering/reference-frame.md` "Look calibration", round 4. p5/p50/sat: world_1 50/115/.325 to
59/128/.416; swamp 63/82/.300 to 46/69/.388; world_4 28/114/.625 to 30/136/.606; metalworld_2 48/153/.374 to
33/135/.424; iceland 121/173/.053 to 67/200/.055 (p99 252 to 232). Lava: irregular two-field plates, darker crust,
opaque cover, `lavaScale` 9, `lavaCrack` 0.2, `lavaGlow` 1.6; the crust still reads orange (fog in-scatter about +45 R,
and a residual (75, 34, 3) with crust and glow zeroed, source not found).

**4. aoDirect:** default 1 kept; no halos on lit ground at the world_1 and metalworld_2 bot poses; world_1 frames equal
at 0 and 1 (contact darkening not measurable there).

**5. GPU (p50 / p95 ms, all `ultra`, fx off):** world_1 6.59/6.91, swamp 7.36/7.74, world_4 6.61/7.05, metalworld_2
9.36/9.74, iceland 7.30/7.73. The earlier iceland 12.85 (scene pass 7.3 ms) did not reproduce (7.35 in the trace run;
particles, clouds and shadow level move it by 0.2 to 0.4 ms). Frame interval p50 10 to 12.6 ms; CPU 3.6 to 5.5 ms.
Swamp's inject 0.22 ms (not 1.67). Sheets (viewed): `sheet-r4-before-after-ref.png`, `sheet-r4-low-medium-ultra.png`,
`sheet-r4-godrays.png`. All-classic `feature:caster` front/side/top decoded-RGB identical to `classic3-after`.
Tests: the touched suites 47 pass; ESLint clean; tsc clean; doc-links PASS (6787 citations, 0 broken).
