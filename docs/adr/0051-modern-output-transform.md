# 0051. The Modern output transform: exposure, the reference-shaped Lottes curve, a grade per map

- **Status:** Proposed (re-architect, T-457, 2026-11-20); needs the independent review
- **Date:** 2026-11-20

## Context

ADR 0015 Decision 4 ships the output stage at identity tone mapping and asks for an ADR, with a comparison, before any
operator is chosen ("ADR B" in [`modern-rendering/roadmap.md`](../modern-rendering/roadmap.md), owner answer 1). The
Modern frame now has a real-time lighting model (T-453): the sun and a hemisphere ambient light every material at
intensity pi in linear HDR, and bloom adds emissive light above 1. Without a curve, everything above 1 clips.

What the reference does ([`modern-rendering/reference-frame.md`](../modern-rendering/reference-frame.md), "Tone and
grade"; [`research/capture-water-post-aa.md`](../modern-rendering/research/capture-water-post-aa.md), sections 4 and
6): bloom is added to the HDR scene; a constant exposure set on the CPU per place (0.283, 0.218), with no histogram or
GPU luminance measurement anywhere in five frames; saturation against luminance (1.03, 1.00); a square root; a
256-entry per-channel curve (toe, a straight middle of slope about 1.6, a shoulder reaching white at an exposed 1.0);
then a 32x32x32 colour LUT, cross-faded between zones by blending the tables. The look is "bright, painterly", with mid
grey shown at about two thirds of white, not a filmic camera response.

The debug `tone` and `grade` levers (2026-11-10, `architecture/levers.md`) already implement the candidates: a Lottes
(GDC 2016) curve whose default shape (contrast 1.08, shoulder 1.48, mid-out 0.43, white point 1) matches the
reference's table within about 0.01 (`work/modern-rendering/tone/curve-check.log`), and three.js r187's AgX, ACES
Filmic, Neutral and Reinhard; and procedural or `.cube` LUTs in the `display` slot.

The comparison frames for this ADR (T-457) are the `lens` feature scene and the world_1 kitchen sink in the real-time
model, measured below.

## Decision

1. **When.** The Modern output transform runs exactly when the frame is lit by the real-time model
   (`lighting.model` `realtime`, i.e. Shadow quality above `classic`). It is not a setting. A `baked` frame (the
   original's lightmaps, authored for an identity output) keeps `NoToneMapping`, so all-classic is Classic and Modern
   fog or bloom over the baked lighting keeps the original's output.
2. **What.** In the `output` stage, on linear HDR after bloom, before the sRGB encode: multiply by a constant
   exposure; mix against Rec. 709 luminance by a saturation; hold each channel at the white point (`tone.whitePoint`,
   1); apply the Lottes curve per channel with the reference fit; clamp; encode sRGB (`renderOutput` with the identity operator). The values are the `tone` levers
   (`tone-params.ts`), read live by uniforms; the shipped defaults are exposure **0.7**, saturation 1, and the
   reference-fitted shape. There is no automatic exposure, as in the reference.
3. **Grade.** A 32x32x32 LUT in the `display` slot, after the encode, is the grade, as in the reference. A grade is
   content of a map (the reference blends two tables per zone); no map ships one yet, so no grade stage is built and
   the frame pays nothing. The debug `grade` levers keep trying them.
4. **Debug comparison.** `tone.enabled` with `tone.curve` replaces the shipped curve with another (or with `none`, the
   clamp) in debug builds, on any Modern output.

   **The white-point hold (T-457 attempt 2).** The Lottes curve reaches 1 at its white point and falls past it (with
   the fitted shape, 0.96 at 1.5 and 0.68 at 4), so without the hold every channel above white darkened: a bright
   orange glow (1, 0.55, 0.2) x 6 x 0.7 came out light blue, sRGB (212, 237, 254), and so did the sun-side sky,
   explosions and lava (the wave-A validator). With the hold the transform rises or holds per channel from 0 to any
   value, grey stays grey, and a highlight burns to white as the reference's do (its curve reaches 0.99 at 0.87 and
   clips; `reference-frame.md`, "Tone and grade"); a saturated highlight keeps its channel order on the way.
   `tone-params.ts` `modernTone` is the CPU twin of the shader, and `tone-params.test.ts` pins it over 0 to 16.

## Why

| Candidate                                                              | Verdict                                                                                                                                                                                                           |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pmndrs `postprocessing` `ToneMappingEffect` (owner rule: pmndrs first) | Rejected: WebGL `EffectComposer` only; the frame is WebGPU and TSL (INV-PLATFORM-001, ADR 0002)                                                                                                                   |
| three.js r187 AgX (`agxToneMapping`)                                   | Rejected: mid grey 0.18 shows at 0.50 against the reference's 0.66 to 0.71, white at 0.79; a darker, flatter, less saturated frame that needs a higher exposure and a grade to approach the look (measured below) |
| three.js r187 ACES Filmic, Neutral, Reinhard                           | Rejected for the same reason: long shoulders that never reach white at the exposed 1.0, where the reference burns highlights to white                                                                             |
| A 256-entry table copied from the captures                             | Rejected: no shader or data from the captures enters the repository; a table also cannot be tuned per lever                                                                                                       |
| **The Lottes curve, reference-fitted** (chosen)                        | Matches the reference's response within about 0.01 over the table; four parameters, all live levers; a few ALU per pixel inside the existing output pass, no texture                                              |
| Automatic exposure (histogram or luminance mips)                       | Rejected: the reference has none; one constant is cheaper and gives the same picture for the same scene, which a competitive game wants                                                                           |
| Gate on a setting or on "any setting above classic"                    | Rejected: a curve on the baked lightmaps changes the original's look under a Classic lighting choice; the lighting model is what makes the scene HDR                                                              |

Measured comparison (T-457, real GPU, 2560x1440): world_1 kitchen sink, pose `bot`, Shadow quality `low`
(the real-time model), one boot with the `--variants` harness (`work/t-457/tone/sink-world_1/`, frames viewed;
`work/t-457/tone-sheet.png`). Luma of the displayed frame (0 to 255):

| Variant                                   | Mean  | p10  | p50   | p90   | Mean saturation |
| ----------------------------------------- | ----- | ---- | ----- | ----- | --------------- |
| Classic (baked, identity)                 | 130.8 | 32.8 | 127.4 | 228.8 | 0.362           |
| Real-time, identity (`tone.curve` `none`) | 121.1 | 43.2 | 96.9  | 220.7 | 0.305           |
| Real-time, Lottes, exposure 0.5           | 127.9 | 45.9 | 108.1 | 222.1 | 0.302           |
| **Real-time, Lottes, exposure 0.7**       | 143.7 | 55.6 | 127.1 | 239.5 | 0.287           |
| Real-time, Lottes, exposure 1             | 159.4 | 67.7 | 148.6 | 251.5 | 0.270           |
| Real-time, AgX (r187), exposure 1         | 116.5 | 43.0 | 108.9 | 189.3 | 0.301           |
| Real-time, ACES Filmic (r187), exposure 1 | 117.3 | 26.0 | 100.6 | 214.6 | 0.360           |
| Real-time, Neutral (r187), exposure 1     | 110.6 | 27.1 | 83.5  | 215.1 | 0.515           |

The exposure rule: the constant that puts the real-time frame's median where the Classic frame's is (127.1 against
127.4 at 0.7), so a player switching lighting models keeps the brightness the original's art was made for, while the
curve lifts the shadows (p10 55.6 against 32.8) and burns highlights to white early, the reference's "bright,
painterly" shape. AgX holds its highlights well below white (p90 189) and ACES and Neutral crush the shadows (p10 26 to
27), the darker, flatter look `reference-frame.md` describes; each would need its own exposure and a grade to approach
the reference.

## Consequences

- The Modern output costs no new pass: the curve is a few instructions in the output quad (measured on minus off
  in the `lens` feature scene at 2560x1440: the output quad 0.35 against 0.27 ms, within the +-0.3 ms noise of a
  shared desktop; `work/t-457/final/feature-lens/variants.json`).
- Exposure is a look value tuned against the reference, not a level; a later sky-state phase (T-460, M-19) may set it
  per place or per time of day on the CPU, as the reference does.
- A map's grade is an asset with a cite when one is authored; the LUT stage and its cross-fade are then built.
- ADR 0015 Decision 4 holds for Classic; this ADR is the Modern half it asked for.

## Amendment 1 (T-467, 2026-11-20): exposure 0.5 and saturation 1.1 under the Modern light balance

**Status:** Proposed (re-architect, T-467); needs the independent review with the rest of this ADR.

The owner judged the all-highest frames "washed" against the reference. Measured on the four kitchen sinks at the bot
pose (`frame-compare look`, T-467; table in [`reference-frame.md`](../modern-rendering/reference-frame.md#look-calibration)),
the cause was not this transform: the Lottes fit maps 0 to 0 and 0.002 to luma 12 (no raised toe). The scene values were
lifted: the real-time model carried the mission's Classic light balance (the ambient about as bright as the sun on flat
ground), the swamp's fog volume bled over the playfield, and a uniform near-camera air haze veiled every dark. T-467
fixes those at their source (the `look` group, `world-fog-layers.ts`, the volumetric air) and then retunes this ADR's
two constants:

- **Exposure 0.5** (was 0.7). The 0.7 rule (the real-time world_1 median at the Classic median) belonged to the
  Classic balance; with the sun at 2.2 times the mission's and the sky ambient at 0.3, 0.5 puts the sinks' medians and
  highlights near the reference frames' (vista p50 113, p95 242) without crushing their texture.
- **Saturation 1.1** (was 1). The reference's own saturation step is 1.00 to 1.03, but its LUT grade then adds colour
  (warm pink at the harbour, warm green in the park). No LUT ships (Decision 3 holds: a grade is per-map content), so a
  10 % saturation gain stands in for the grade's average effect; mean saturation of the sinks lands inside the
  reference's 0.24 to 0.46.

Rejected: lowering `tone.midOut` or raising `tone.contrast` to darken the frame. The curve already matches the
reference's within 0.01; bending it would hide the scene-side lifts instead of removing them, and would crush the
hand-painted texture in the dark half that the reference keeps.
