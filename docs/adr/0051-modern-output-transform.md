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

## Amendment 2 (T-517, 2026-11-29): Khronos PBR Neutral, unclamped HDR and per-map procedural grade

**Status:** Proposed (re-analyst, T-517 Part A); needs the independent review and owner sign-off with the rest of this
ADR.

### Context

Two defects traced to the output path in T-517 (`work/look-pass/proposal.md` section 1):

1. **Pre-output clamp in the additive composite.** `additive-pass.ts` encoded linear HDR to sRGB, clamped to `[0, 1]`,
   added the additive particle buffer, and decoded back to linear before bloom and tone mapping. Under `realtime`
   lighting, any lit surface or highlight above 1 was hard-clipped before the output transform ever saw it, while
   dense additive particle stacks saturated into wide flat colour rims.
2. **Midtone lift and early clipping under Lottes.** The Amendment 1 Lottes curve lifts mid-grey (0.18 -> ~0.66) and
   clips at `whitePoint = 1`, which washed snow texture on `iceland` (p50 228, p99 254, local contrast 12.05) and
   flattened midtone colour saturation across bright maps (`world_5` sat 0.250, `metalworld_2` sat 0.264) while still
   requiring a per-map grade to preserve each mission's mood without global saturation distortion.

### Decision

1. **Unclamped linear HDR additive composite (`additive-pass.ts`, `additive-composite.ts`).** When
   `lighting.model === 'realtime'`, `composite` keeps `scene.rgb` unclamped linear HDR and adds the light the
   original's per-channel clip gives the particles, `L(min(1, E(clamp(scene)) + S)) - L(E(clamp(scene)))`, plus a
   neutral lift of up to `emissive.additiveCore` (1.5) where every channel of that sum clips, so the white-hot core
   reads white through the curve's shoulder over the original's core area and the edges keep the original's hues (T-517
   Part G; the first Amendment 2 build added a hue-kept knee of the sum, which read lavender on dense blue stacks:
   `work/look-pass/validate/fx-world_5.jpg`). When `lighting.model === 'baked'` (Classic), `composite` runs the
   unchanged `L(min(1, E(scene) + S))` path so all-classic frames stay byte-identical.
2. **Khronos PBR Neutral output transform (`output-transform.ts`, `tone-params.ts`).** Under `realtime` lighting, the
   Modern `output` stage replaces Lottes with three.js r187's Khronos PBR Neutral (`neutralToneMapping`,
   `ToneMappingFunctions.js:173-200`):
   - **Exposure:** `0.85 * 2^exposureBias` (no auto-exposure).
   - **Saturation:** Rec. 709 luminance mix at `1.05 * outputSaturation`.
   - **Shadow-anchor contrast:** one pre-curve power pivoted about `0.18` (`pow(max(c / 0.18, 1e-7), contrast) * 0.18`)
     at `contrast = 1.04 * mapContrast`.
   - **Tone curve:** `neutralToneMapping(contrasted, 1)` (linear up to `0.04` toe, 1:1 hue-preserving midtones up to
     `0.76`, smooth desaturation shoulder to `1.0` with no early hard clip), followed by sRGB encode.
   - **Debug comparison & CPU twin:** `tone.enabled` + `tone.curve` (`neutral`, `painterly`, `agx`, `aces`, `reinhard`,
     `none`) remain available in debug builds; `tone-params.ts` exports `neutralTone` and updates `modernTone` as the
     CPU twin pinned by `tone-params.test.ts`.
3. **Bounded per-map procedural 32x32x32 LUT grade in the `display` slot (`output-transform.ts`, `modern-look.ts`,
   `pipeline.ts`).** Replaces Decision 3's empty grade slot with one procedural 32x32x32 RGBA8 `Data3DTexture` mounted
   in the `display` slot (`order: 0`, after sRGB encode, before `lens`) whenever `output === 'modern'`. Each shipped
   map supplies an authored `MapGrade` row in `MAP_LOOKS` (`whiteBalance`, `shadowTint`, `highlightTint`, `saturation`,
   `contrast`, `strength`), clamped in code to `GRADE_LIMITS` (WB offset `±0.06`, shadow/highlight tints `±0.035`,
   S-contrast `±0.10`, saturation `0.7..1.3`) so a grade can refine mood without rewriting a map's identity. One
   preallocated `Uint8Array(32^3 * 4)` and one `Data3DTexture` are reused and rebaked only when the map or a `grade`
   lever changes (zero per-frame allocation). The canned `warm`/`cool`/`sunset`/`teal-orange`/`muted` presets are
   removed; the debug `.cube` loader (`match.loadLut` + `grade.lut = 'custom'`) is kept.

4. **Liquid surfaces leave the curve and the grade as Classic shows them (T-517 Part G, `liquid-output.ts`).** The
   water, acid and lava colour hooks hand the curve and the grade the colour they turn back into the Classic surface's
   display: the Classic surface, encoded as Classic shows it, through the mounted grade's inverse 32^3 table (baked
   beside the forward one by fixed-point iteration) and the curve's exact inverse (`modernOutputInverse`). The owner's
   rule (2026-11-29: water surfaces the same as the original at every level) holds through the per-map grade, which
   keeps its mood elsewhere.

### Measured comparison: Lottes (Amendment 1) vs Neutral + map grade (Amendment 2)

Real GPU (`nvidia/ampere`, `high=false`, `1280x720`, `ultra`, `bot` pose, `frame-compare look` crop `26,43,896,640`,
0 WebGPU/console errors; `work/look-pass/a/lottes-cmp/` vs `work/look-pass/a/ultra/`,
`work/look-pass/a/sheets/lottes-vs-neutral.jpg`; run records under `work/runs/0876599f-0bff7ff8d46782bb/`):

| Map            | Variant                         | p1  | p5  | p50 | p95 | p99 | Mean  | Sat.  | Local contrast | Below 32 |
| -------------- | ------------------------------- | --- | --- | --- | --- | --- | ----- | ----- | -------------- | -------- |
| `iceland`      | Lottes (Amd 1, no grade)        | 60  | 120 | 228 | 253 | 254 | 216.8 | 0.101 | 12.05          | 0.002    |
| `iceland`      | **Neutral + map grade (Amd 2)** | 36  | 113 | 196 | 236 | 239 | 189.3 | 0.134 | 19.31          | 0.008    |
| `world_5`      | Lottes (Amd 1, no grade)        | 112 | 151 | 204 | 252 | 254 | 205.4 | 0.250 | 3.87           | 0.000    |
| `world_5`      | **Neutral + map grade (Amd 2)** | 89  | 118 | 185 | 242 | 244 | 185.2 | 0.345 | 4.77           | 0.001    |
| `metalworld_2` | Lottes (Amd 1, no grade)        | 35  | 43  | 155 | 176 | 196 | 136.0 | 0.264 | 7.84           | 0.004    |
| `metalworld_2` | **Neutral + map grade (Amd 2)** | 15  | 22  | 124 | 148 | 172 | 105.2 | 0.422 | 7.97           | 0.122    |

Across all three maps, Neutral removes the p95/p99 252-254 highlight ceiling, increases texture local contrast on
`iceland` by +60 % (`12.05 -> 19.31`) while unbleaching the bot, lifts clean colour saturation (`world_5`
`0.250 -> 0.345`, `metalworld_2` `0.264 -> 0.422`) without hue skew, and caps whole-frame 255 clipping at `0.008 %`
across all 28 ultra+medium sink frames.

### Consequences

- Classic (`baked` lighting) stays byte-identical (`feature:caster` `front`/`side`/`top` `cmp`-identical before and
  after).
- Two 32x32x32 RGBA8 textures (the grade and its inverse, 128 KB each) are allocated per Modern pipeline and disposed
  with it; zero per-frame allocation.
- `tone.curve = 'painterly'` stays available in debug builds for side-by-side owner inspection against Lottes.
