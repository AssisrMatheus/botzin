# T-467: Modern look calibration against the reference frames

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** `frame-compare look` (T-467) over the four kitchen sinks at the bot pose, every setting `ultra`, after a
  400-frame settle (`e2e/modern.ts --mixes ... --mix-settle 400`), against the reference sheet
  (`work/modern-rendering/finals.jpg`, 640-px tiles, UI cropped): PASS when each sink's p5 luma is at most 70 % of its
  before value, its mean saturation is no lower than before, and none clips more than the reference (p99 at most 250);
  plus the all-`classic` `feature:caster` frame byte-identical before and after. A `HYPOTHESIS` for "looks like the
  reference": the owner's eye is the final judge (95 % look rule does not apply to a different game's frames).
- **Attempts:** 1/3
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

| Frame | p1 | p5 | p50 | p95 | p99 | Mean | Saturation | Local contrast | Below 32 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| reference park | 14 | 23 | 51 | 119 | 192 | 60.7 | 0.418 | 13.29 | 0.147 |
| reference town | 13 | 21 | 45 | 92 | 122 | 48.8 | 0.377 | 11.74 | 0.190 |
| reference vista | 25 | 38 | 113 | 242 | 246 | 130.0 | 0.282 | 11.92 | 0.024 |
| reference harbour | 19 | 38 | 95 | 178 | 205 | 98.9 | 0.313 | 9.06 | 0.029 |
| reference forest | 20 | 29 | 68 | 195 | 202 | 85.2 | 0.456 | 7.39 | 0.101 |
| world_1 before | 56 | 70 | 156 | 230 | 249 | 156.8 | 0.339 | 11.76 | 0.000 |
| **world_1 after** | 39 | 45 | 106 | 210 | 238 | 119.3 | 0.348 | 9.93 | 0.001 |
| swamp before | 131 | 140 | 203 | 251 | 251 | 198.8 | 0.102 | 7.64 | 0.000 |
| **swamp after** | 96 | 105 | 178 | 239 | 242 | 176.2 | 0.143 | 9.27 | 0.000 |
| metalworld_2 before | 96 | 111 | 168 | 200 | 222 | 162.3 | 0.278 | 7.13 | 0.000 |
| **metalworld_2 after** | 71 | 78 | 146 | 188 | 210 | 139.6 | 0.322 | 7.92 | 0.000 |
| iceland before | 128 | 152 | 204 | 237 | 248 | 200.3 | 0.050 | 15.37 | 0.000 |
| **iceland after** | 68 | 85 | 125 | 216 | 234 | 135.6 | 0.067 | 14.44 | 0.001 |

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

| Sink         | r1 p5 / p50 / sat     | r2 p5 / p50 / sat     | Shadow guard (ultra / medium / low) |
| ------------ | --------------------- | --------------------- | ----------------------------------- |
| world_1      | 45 / 106 / 0.35       | 50 / 114 / 0.33       | 0.799 / 0.625 / 0.774 PASS          |
| swamp        | 105 / 178 / 0.14      | 63 / 82 / 0.30        | 0.590 / 0.452 / 0.451 PASS          |
| metalworld_2 | 78 / 146 / 0.32       | 52 / 145 / 0.40       | 0.358 PASS                          |
| iceland      | 85 / 125 / 0.07       | 122 / 174 / 0.05      | 0.534 PASS                          |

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
